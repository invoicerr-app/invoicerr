/**
 * The one hook every document event calls to enqueue the declarations it makes due (issue #768).
 *
 * Three callers, one per event:
 *   - `issued`: the invoice "validate" action, once the document is numbered and locked without being
 *     sent (`actions/invoice-actions.ts`);
 *   - `sent`: `actions/async-send.ts`, after the delivery and the "sent" write (`report-on-send.ts`);
 *   - `payment`: the invoice "record-payment" action, after the payment row is written
 *     (`actions/invoice-actions.ts`).
 *
 * Each event asks the v2 catalog for the provider obligations of the seller's country whose
 * `trigger` it fires, classifies each against the operation (`classify.ts`), and enqueues the first
 * one that covers it. A `sent` event also fires the `issued` obligations: a document sent straight
 * from draft is issued by that send, and one validated earlier has already been declared, which the
 * runner checks against the journal before declaring again (`reporting-runner.ts`). A periodic
 * (`period-end`) obligation is never fired by a document event.
 *
 * ## Never silent, never throwing
 *
 * This function NEVER throws: the event it follows has already happened (a numbered invoice, a
 * delivered invoice, recorded money) and must not look failed because its declaration could not be
 * enqueued. Every outcome that matters is journaled on the document's own `DocumentAuthorityEvent`
 * timeline, under the obligation's own provider id, so the Declarations screen
 * (`list-declarations.ts`) shows it:
 *   - an operation the law may cover but whose facts are missing (no client type, no company size
 *     category) is journaled `report:blocked` with the classifier's reason, never declared on a guess;
 *   - an enqueue failure (a Redis hiccup) is journaled `report:failed`, the same code the runner uses
 *     once every retry is exhausted: from the screen's point of view both mean "this declaration will
 *     not happen on its own".
 *   - a payment the person marked as already declared is journaled `report:not-required`, and one that
 *     became declarable after it was let through unasked is journaled `report:blocked`.
 * Resolving whether an obligation exists at all failing is only logged: there is no provider id yet
 * to journal it under.
 *
 * A country with no provider obligation for the event returns at once, having read nothing else.
 */
import { logger } from '@/logger/logger.service';

import { journalSyntheticEvent } from '../conformity/authority-events.persistence';
import { resolveCompanyCountryCode } from '../country-policy/country-policy';
import { findOwnedDocument } from '../persistence';
import { DocumentActionQueueDispatcher } from '../queue/queue.constants';
import { classifyObligation, DeclarationOperation, needsOperationFacts } from './classify';
import { isDeliveredCopy, TRANSPORT_COPY_PROVIDER_ID } from './delivered-copy';
import { defaultReportingObligationCatalogV2, ReportingObligationCatalogV2 } from './obligation-catalog';
import { ObligationTrigger, ReportingObligation } from './obligation-v2';
import { loadDeclarationOperation } from './operation-context';
import {
  declarationSubjectKey,
  REPORT_BLOCKED_STATUS_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_NOT_REQUIRED_STATUS_CODE,
} from './report-job';

export type DocumentEvent = 'issued' | 'sent' | 'payment';

/** Which obligation triggers each document event fires. */
const TRIGGERS_FIRED_BY: Record<DocumentEvent, readonly ObligationTrigger[]> = {
  issued: ['issued'],
  sent: ['issued', 'sent'],
  payment: ['payment'],
};

export interface DocumentEventInput {
  event: DocumentEvent;
  companyId: string;
  typeId: string;
  documentId: string;
  queueDispatcher: DocumentActionQueueDispatcher;
  /** Required for a `payment` event: the recorded payment the declaration is about. */
  payment?: { paymentId: string; amountMinor: number; paidAt: string };
  /** The user's answer that the declaration was already filed elsewhere: journaled, never sent. */
  alreadyDeclared?: boolean;
  /** Set when the payment needed no answer at the time it was recorded: it must then never be sent. */
  answerMissing?: boolean;
}

/** How each event names itself in a log line. */
const EVENT_LABEL: Record<DocumentEvent, string> = {
  issued: 'an issuance',
  sent: 'a successful send',
  payment: 'a recorded payment',
};

export const ALREADY_DECLARED_REASON = 'Nothing was sent: this payment was marked as already declared.';

export const ANSWER_MISSING_REASON =
  'Nothing was sent: this payment became declarable while it was being recorded, so nobody was asked ' +
  'whether it was already declared. Reverse it and record it again to answer.';

interface ObligationResolution {
  /** The provider the first covering obligation names. */
  providerId?: string;
  /** The first obligation that could not be classified, when none covers the operation. */
  blocked?: { providerId: string; reason: string; obligation: ReportingObligation };
}

interface ResolveObligationInput {
  event: DocumentEvent;
  companyId: string;
  typeId: string;
  documentId: string;
  payment?: { amountMinor: number; paidAt: string };
}

async function resolveObligation(
  { event, companyId, typeId, documentId, payment }: ResolveObligationInput,
  catalog: ReportingObligationCatalogV2,
): Promise<ObligationResolution> {
  const countryCode = await resolveCompanyCountryCode(companyId);
  if (!countryCode) return {};
  const triggers = TRIGGERS_FIRED_BY[event];
  const candidates = catalog
    .providerObligationsFor(countryCode, typeId)
    .filter((candidate) => triggers.includes(candidate.trigger))
    .flatMap((candidate) => {
      const id = ReportingObligationCatalogV2.providerChannelId(candidate);
      return id ? [{ candidate, providerId: id }] : [];
    });
  if (candidates.length === 0) return {};

  // An unscoped obligation with no window and no seller condition (Portugal's) needs no operation
  // facts, so it never reads the client or the articles. A payment always does: its classifier
  // judges the invoice's lines and the seller's VAT-on-collection option.
  const needsOperation =
    event === 'payment' || candidates.some(({ candidate }) => needsOperationFacts(candidate));
  const operation: DeclarationOperation | undefined = needsOperation
    ? await loadDeclarationOperation({
        companyId,
        typeId,
        documentId,
        kind: event === 'payment' ? 'payment' : 'invoice',
        payment: payment ? { amountMinor: payment.amountMinor, paidAt: payment.paidAt } : undefined,
      })
    : undefined;
  let blocked: ObligationResolution['blocked'];
  for (const candidate of candidates) {
    const verdict = classifyObligation(candidate.candidate, operation);
    if (verdict.status === 'in') return { providerId: candidate.providerId };
    // A later obligation may still cover the operation: only the absence of ANY covering one makes
    // this a blocked declaration.
    if (verdict.status === 'undetermined' && !blocked) {
      blocked = {
        providerId: candidate.providerId,
        reason: verdict.reason,
        obligation: candidate.candidate,
      };
    }
  }
  if (blocked?.providerId === TRANSPORT_COPY_PROVIDER_ID) {
    const { channelProviderId } = await findOwnedDocument(companyId, typeId, documentId);
    if (isDeliveredCopy(blocked.obligation, channelProviderId)) return { providerId: blocked.providerId };
  }
  return { blocked };
}

/** Whether recording this payment would send a declaration. Reads only, and throws when it cannot
 *  tell, so the caller records nothing rather than send on a guess. */
export async function wouldDeclarePayment(
  input: Omit<ResolveObligationInput, 'event' | 'payment'> & {
    payment: { amountMinor: number; paidAt: string };
  },
  catalog: ReportingObligationCatalogV2 = defaultReportingObligationCatalogV2,
): Promise<boolean> {
  const { providerId } = await resolveObligation({ ...input, event: 'payment' }, catalog);
  return providerId !== undefined;
}

export async function reportOnDocumentEvent(
  input: DocumentEventInput,
  catalog: ReportingObligationCatalogV2 = defaultReportingObligationCatalogV2,
): Promise<void> {
  const { event, companyId, typeId, documentId, queueDispatcher, payment } = input;
  // A dispatcher with no `enqueueReport` (the bare `{ enqueueAction }` mocks many action specs use,
  // see `queue/queue.constants.ts`) cannot report: no capability, no effect, never a crash.
  if (!queueDispatcher.enqueueReport) return;
  const details = { companyId, typeId, documentId, event, paymentId: payment?.paymentId };
  if (event === 'payment' && !payment) {
    logger.error('A payment event reached the declaration hook without its payment', {
      category: 'documents',
      details,
    });
    return;
  }

  let resolution: ObligationResolution;
  try {
    resolution = await resolveObligation(input, catalog);
  } catch (error) {
    logger.error(`Failed to resolve a reporting obligation after ${EVENT_LABEL[event]}`, {
      category: 'documents',
      details: { ...details, message: error instanceof Error ? error.message : String(error) },
    });
    return;
  }
  const { providerId, blocked } = resolution;

  if (input.alreadyDeclared) {
    const target = providerId ?? blocked?.providerId;
    if (target) {
      await journalOrLog(
        companyId,
        documentId,
        target,
        REPORT_NOT_REQUIRED_STATUS_CODE,
        ALREADY_DECLARED_REASON,
        { ...details, providerId: target },
        declarationSubjectKey(payment?.paymentId),
      );
    }
    return;
  }

  if (!providerId) {
    if (blocked) {
      await journalOrLog(
        companyId,
        documentId,
        blocked.providerId,
        REPORT_BLOCKED_STATUS_CODE,
        blocked.reason,
        {
          ...details,
          providerId: blocked.providerId,
        },
        declarationSubjectKey(payment?.paymentId),
      );
    }
    return;
  }

  if (input.answerMissing) {
    await journalOrLog(
      companyId,
      documentId,
      providerId,
      REPORT_BLOCKED_STATUS_CODE,
      ANSWER_MISSING_REASON,
      { ...details, providerId },
      declarationSubjectKey(payment?.paymentId),
    );
    return;
  }

  try {
    await queueDispatcher.enqueueReport({
      companyId,
      documentId,
      typeId,
      providerId,
      ...(payment ? { paymentId: payment.paymentId } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`Failed to enqueue a declaration after ${EVENT_LABEL[event]}`, {
      category: 'documents',
      details: { ...details, providerId, message },
    });
    await journalOrLog(
      companyId,
      documentId,
      providerId,
      REPORT_FAILED_STATUS_CODE,
      `Could not enqueue the ${payment ? 'payment ' : ''}declaration job: ${message}`,
      { ...details, providerId, originalMessage: message },
      declarationSubjectKey(payment?.paymentId),
    );
  }
}

/**
 * Journals a synthetic declaration event, and only logs if even that write fails. `subjectKey` keeps
 * each payment's entry apart from the invoice's own and from every other payment of the same invoice
 * (`report-job.ts#declarationSubjectKey`).
 */
async function journalOrLog(
  companyId: string,
  documentId: string,
  providerId: string,
  statusCode: string,
  reason: string,
  details: Record<string, unknown>,
  subjectKey: string,
): Promise<void> {
  try {
    const journaled = await journalSyntheticEvent(
      companyId,
      documentId,
      providerId,
      statusCode,
      reason,
      undefined,
      subjectKey,
    );
    if (journaled === 0) {
      // A dedup no-op (`DocumentAuthorityEvent`'s own `@@unique`): an earlier attempt already
      // journaled this same code for this document.
      logger.info(`${statusCode} for document ${documentId} ("${providerId}") was already journaled.`, {
        category: 'documents',
      });
    }
  } catch (journalError) {
    logger.error(`Could not journal ${statusCode} for document ${documentId} ("${providerId}")`, {
      category: 'documents',
      details: {
        ...details,
        journalMessage: journalError instanceof Error ? journalError.message : String(journalError),
      },
    });
  }
}
