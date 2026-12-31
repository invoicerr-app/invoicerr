/**
 * The Prisma-touching half of the declarative-reporting mechanism — resolves a provider, rebuilds the
 * `DeclaredInvoice` (never trusting anything cached at enqueue time — the same "resolve fresh, every
 * time" discipline `conformity/conformity-sweep-runner.ts#runPoll` and
 * `schedules/schedule-sweep-runner.ts#runOccurrence` already hold), calls it, and journals the result
 * into the EXISTING `DocumentAuthorityEvent` table (`conformity/authority-events.persistence.ts`) —
 * reused verbatim, not reimplemented: a declaration IS an authority event (NAV's transactionId,
 * myDATA's MARK), so it belongs in the exact same append-only journal a conformity poll result does,
 * visible in the SAME timeline (`GET /documents/:id/authority-events`), under a DIFFERENT
 * `providerId` ("nav"/"mydata" rather than "pdp"/"ksef"/…) — the architecture note being:
 * declaring is not delivering, but it IS conformity-shaped.
 *
 * Consumed by `queue/processors/document-action.processor.ts`, exactly one more `job.name` branch on
 * the SAME `Q_DOCUMENT_ACTION` queue (`report-job.ts`'s own header).
 */
import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';
import { fromMinor } from '@/utils/financial';

import {
  createAuthorityEvents,
  hasDeclarationResult,
  isMarkedDone,
  journalSyntheticEvent,
  listAuthorityEvents,
} from '../conformity/authority-events.persistence';
import { ChannelNotConnectedError } from '../conformity/authority-status-poller';
import {
  DECLARATION_REFERENCE_KINDS,
  DeclarationProviderRegistry,
  DeclarationProvider,
  DeclarationReferenceKind,
  DeclarationResult,
  DeclaredInvoice,
  DeclaredPayment,
} from './declaration-provider';
import { buildDeclaredInvoice, UndeclarableDocumentError } from './build-declared-invoice';
import { classifyObligation, DeclarationVerdict, needsOperationFacts } from './classify';
import { isDeliveredCopy } from './delivered-copy';
import { ObligationChannel, ReportingObligation } from './obligation-v2';
import { defaultReportingObligationCatalogV2 } from './obligation-catalog';
import { loadDeclarationOperation } from './operation-context';
import { DocumentTypeRegistry } from '../descriptors/type-registry';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { resolveCreditNoteFormatSource } from '../formats/credit-note-source';
import { withIssuedBuyerIdentifiers } from '../buyer-identifiers/frozen-buyer-identifiers';
import { clientToFormatParty, companyToFormatParty } from '../formats/party-snapshot';
import { findOwnedDocument } from '../persistence';
import { announceAuthorityEvent } from '../queue/document-authority-webhook';
import { DocumentWebhookEmitter } from '../queue/document-webhooks';
import { DocumentEventsPublisher } from '../queue/document-events-publisher';
import {
  declarationSubjectKey,
  REPORT_BLOCKED_STATUS_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_NOT_REQUIRED_STATUS_CODE,
  ReportJobData,
} from './report-job';
import { decryptCompany } from '@/modules/company/company-codec';
import { decryptClient } from '../../clients/contacts/client-contact-codec';

export class InvalidDeclarationResultError extends Error {}

/**
 * The hard contract this whole mechanism refuses to relax: a journaled declaration success must
 * carry a REAL, non-empty authority identifier — never an empty string, never `undefined` coerced to
 * a truthy-looking placeholder. Throws (never returns a verdict) so a provider bug that would
 * otherwise journal a hollow "success" is treated exactly like any other unexpected failure — left
 * to propagate, retried by BullMQ, and eventually recorded as `report:failed` if it never resolves
 * (see `runReport`'s own header) — NEVER silently accepted as a real declaration.
 */
export function assertNonEmptyDeclarationResult(result: DeclarationResult, providerId: string): void {
  if (!result.statusCode?.trim()) {
    throw new InvalidDeclarationResultError(
      `Declaration provider "${providerId}" returned an empty statusCode — refusing to journal it.`,
    );
  }
  if (!result.authorityId?.trim()) {
    throw new InvalidDeclarationResultError(
      `Declaration provider "${providerId}" returned an empty authorityId (transactionId/MARK) — ` +
        'refusing to journal it.',
    );
  }
  if (result.referenceKind !== undefined && !DECLARATION_REFERENCE_KINDS.includes(result.referenceKind)) {
    throw new InvalidDeclarationResultError(
      `Declaration provider "${providerId}" returned an unknown reference kind "${String(result.referenceKind)}" ` +
        `(expected one of ${DECLARATION_REFERENCE_KINDS.join(', ')}); refusing to journal it.`,
    );
  }
}

/** Who minted a declaration's `authorityId`; absent reads as the authority, its historical meaning. */
export function declarationReferenceKindOf(result: DeclarationResult): DeclarationReferenceKind {
  return result.referenceKind ?? 'authority';
}

/** The provider channel of the first obligation that covers the operation. */
export function coveringChannelOf(
  verdicts: { obligation: ReportingObligation; verdict: DeclarationVerdict }[],
  providerId: string,
): ObligationChannel | undefined {
  const covering = verdicts.find(({ verdict }) => verdict.status === 'in');
  return covering?.obligation.channels.find(
    (channel) => channel.dischargedBy === 'provider' && channel.id === providerId,
  );
}

/**
 * The lifecycle status the first covering obligation's channel for this provider names, if any. An
 * obligation the catalog no longer names (an in-flight job) has no verdict here and declares as a
 * separate payment record, the behaviour it was enqueued under.
 */
export function lifecycleStatusOf(
  verdicts: { obligation: ReportingObligation; verdict: DeclarationVerdict }[],
  providerId: string,
): string | undefined {
  return coveringChannelOf(verdicts, providerId)?.lifecycleStatus;
}

/**
 * Splits a received amount across the invoice's own VAT rates, proportionally to each rate's share of
 * the invoice's gross total. The taxable and VAT parts follow from the received amount, never from
 * the invoice's own totals: a partial payment declares only the money actually collected.
 *
 * Exported for the runner's own spec: the arithmetic is the part a provider must never re-derive.
 */
export function splitPaymentByVatRate(
  invoice: DeclaredInvoice,
  amount: number,
): DeclaredPayment['subtotals'] {
  const totalGross = invoice.lines.reduce((sum, line) => sum + line.grossAmount, 0);
  if (!(totalGross > 0) || !(amount > 0)) {
    throw new Error('Cannot split a payment against an invoice with no positive gross total.');
  }

  const grossByRate = new Map<number, number>();
  for (const line of invoice.lines) {
    if (line.vatRatePercent === null) {
      throw new Error(
        `Cannot declare a payment for invoice ${invoice.number}: a line has no resolvable VAT rate.`,
      );
    }
    grossByRate.set(line.vatRatePercent, (grossByRate.get(line.vatRatePercent) ?? 0) + line.grossAmount);
  }

  const entries = [...grossByRate.entries()].sort(([left], [right]) => left - right);
  const round = (value: number) => Math.round(value * 100) / 100;
  let allocated = 0;

  return entries.map(([rate, gross], index) => {
    const share =
      index === entries.length - 1 ? round(amount - allocated) : round((amount * gross) / totalGross);
    allocated = round(allocated + share);
    const taxableAmount = round(share / (1 + rate / 100));
    return { vatRatePercent: rate, taxableAmount, vatAmount: round(share - taxableAmount) };
  });
}

/** The calendar day a payment is declared under, as both the classifier and the provider read it. */
function paymentDay(paidAt: Date): string {
  return paidAt.toISOString().slice(0, 10);
}

@Injectable()
export class ReportingRunner {
  private readonly logger = new Logger(ReportingRunner.name);

  constructor(
    private readonly providerRegistry: DeclarationProviderRegistry,
    private readonly typeRegistry: DocumentTypeRegistry,
    // `@Optional()` for the same reason
    // `ConformitySweepRunner`'s own `eventsPublisher` is: a SIDE CHANNEL, never load-bearing for a
    // declaration's own correctness, so every EXISTING spec constructing this runner with two args
    // keeps passing unchanged. Production wiring is a MANUAL `useFactory` (`documents-core.module.ts`)
    // rather than a plain class provider (unlike `ConformitySweepRunner`) — this constructor's own
    // `@Optional()` decorators only take effect when NEST itself instantiates the class via
    // reflection, never through a hand-written `new ReportingRunner(...)` call, so the factory MUST
    // pass every argument explicitly; this had silently never happened for this exact field (fixed
    // alongside adding `webhookDispatcher` below).
    @Optional() private readonly eventsPublisher?: DocumentEventsPublisher,
    // `DOCUMENT_AUTHORITY_EVENT`'s own emitter, the identical "side channel,
    // `@Optional()`" posture `eventsPublisher` holds — see that field's own comment just above for why
    // the manual factory in `documents-core.module.ts` has to pass this explicitly too. Typed as the
    // narrow `DocumentWebhookEmitter` interface, never the concrete `WebhookDispatcherService` class —
    // see `queue/document-webhooks.ts`'s own `DOCUMENT_WEBHOOK_EMITTER` token header for why: the
    // concrete class drags `webhooks.service.ts` → `drivers/discord.driver.ts` → `@teever/ez-hook`
    // into every file that imports it, breaking this class's own spec (and every OTHER spec that
    // transitively imports it) under ts-jest. The factory resolves the REAL instance via that token
    // (`inject: [..., DOCUMENT_WEBHOOK_EMITTER]`) — this parameter only ever sees the interface.
    @Optional() private readonly webhookDispatcher?: DocumentWebhookEmitter,
  ) {}

  /**
   * Runs ONE declaration attempt. Returns normally (never throws) for the two outcomes this
   * mechanism considers "handled": a real success (journaled), or a missing/invalid credential
   * (`report:blocked`, journaled, NEVER retried — see `report-job.ts`'s own header). Any OTHER
   * failure PROPAGATES — deliberately, unlike `ConformitySweepRunner.runPoll` (which never throws at
   * all): this is a ONE-SHOT job, not a recurring sweep, so BullMQ's own `attempts`/backoff
   * (`DocumentQueueDispatcher.enqueueReport`) is the genuine retry mechanism, exactly like an
   * ordinary "send" action job. Only once every retry is exhausted does
   * `recordTerminalFailure` (called from the processor's own `onFailed`, mirroring
   * `mark-send-failed.ts`) journal `report:failed`.
   */
  async runReport(data: ReportJobData): Promise<{ journaled: number }> {
    const provider = this.providerRegistry.resolve(data.providerId);
    if (!provider) {
      // Defensive only: `on-document-event.ts` only ever enqueues a provider id a
      // `reporting/data/*.json` fact named, and the registry is built from that same set in
      // production. Loud, never a silent no-op.
      this.logger.warn(`No declaration provider registered for "${data.providerId}" — nothing declared.`);
      return { journaled: 0 };
    }

    const subjectKey = declarationSubjectKey(data.paymentId);
    if (await isMarkedDone(data.companyId, data.documentId, data.providerId, subjectKey)) {
      this.logger.log(`Document ${data.documentId} was marked as declared to "${data.providerId}".`);
      return { journaled: 0 };
    }
    if (data.attempt && data.paymentId && (await this.isReversed(data))) {
      return {
        journaled: await this.journalSynthetic(
          data,
          REPORT_NOT_REQUIRED_STATUS_CODE,
          'Nothing was sent: the payment was cancelled.',
        ),
      };
    }

    // The obligations this job may discharge: the payment ones for a payment job, the document ones
    // (issued or sent) otherwise, so a payment never re-declares the invoice and the reverse.
    const providerObligations = defaultReportingObligationCatalogV2.obligationsForProvider(
      data.providerId,
      data.typeId,
    );
    const ownObligations = providerObligations.filter((obligation) =>
      data.paymentId ? obligation.trigger === 'payment' : obligation.trigger !== 'payment',
    );

    // Declared once (issue #768): validating fires the `issued` obligation and a later send fires it
    // again. The job id already dedups a second enqueue while the first job is still in BullMQ's
    // history, but that history is bounded, so the journal is the durable answer. Only for a provider
    // with no payment obligation on this type: one that also declares payments under the same id
    // (France's platform) journals both under the same codes, so its events cannot tell an invoice
    // declaration from a payment one, and its documents are declared from the send alone.
    if (
      !data.paymentId &&
      !providerObligations.some((obligation) => obligation.trigger === 'payment') &&
      (await hasDeclarationResult(data.companyId, data.documentId, data.providerId))
    ) {
      this.logger.log(
        `Document ${data.documentId} was already declared to "${data.providerId}": nothing declared again.`,
      );
      return { journaled: 0 };
    }

    const document = await findOwnedDocument(data.companyId, data.typeId, data.documentId);
    const source = await this.resolvePricingSource(data, document);

    // The buyer: the document's own `client`, or, for a credit note, the corrected invoice's
    // (`resolvePricingSource`).
    const clientId = (source.pricingData ?? (document.data as Record<string, unknown> | null))?.client;

    const [company, client] = await Promise.all([
      prisma.company.findUniqueOrThrow({
        where: { id: data.companyId },
        include: { partyIdentifiers: true },
      }),
      // Scoped by companyId — `clientId` comes straight off the document's own `data.client`, never
      // checked for existence at write time (descriptors/field-kinds.ts's own comment on the
      // 'reference' kind), so a bare `findUniqueOrThrow` would happily hand back another tenant's
      // client instead of throwing. `findFirstOrThrow` keeps this call's existing "propagate, never
      // swallow" contract (this function's own header) for a foreign id exactly as it already did for
      // a nonexistent one.
      typeof clientId === 'string' && clientId
        ? prisma.client.findFirstOrThrow({
            where: { id: clientId, companyId: data.companyId },
            include: { partyIdentifiers: true, contacts: true },
          })
        : Promise.resolve(undefined),
    ]);

    const declaredInvoice = buildDeclaredInvoice(
      data.typeId,
      source.descriptor,
      {
        ...document,
        linePriceRoundedFirst: source.linePriceRoundedFirst ?? document.linePriceRoundedFirst,
      },
      companyToFormatParty(decryptCompany(data.companyId, company)),
      client
        ? clientToFormatParty(withIssuedBuyerIdentifiers(decryptClient(client), document))
        : // No buyer on file at all (unreachable for a genuinely SENT invoice — every shipped type
          // requires a client to reach "sent" — but never trusted blind): an empty party rather than
          // a crash, so a genuine platform-side rejection ("buyer identity missing") is what surfaces,
          // named, rather than a bare TypeError here.
          {
            name: '',
            address: '',
            addressLine2: null,
            city: '',
            postalCode: '',
            country: null,
            partyIdentifiers: [],
          },
      { pricingData: source.pricingData, correctedInvoice: source.correctedInvoice },
    );

    const payment = data.paymentId
      ? await prisma.documentPayment.findFirst({
          where: { id: data.paymentId, companyId: data.companyId, documentId: data.documentId },
        })
      : null;
    if (data.paymentId && !payment) {
      throw new Error(
        `Payment "${data.paymentId}" was not found on document ${data.documentId}  -  refusing to ` +
          'declare a payment that no longer exists.',
      );
    }

    // Re-classified at run time, never trusted from enqueue time: the company profile, the client or
    // the document may have changed while the job waited (or between two BullMQ attempts). A fact
    // that no longer covers the operation sends nothing; an operation that became unclassifiable is
    // journaled `report:blocked`, never declared on a guess.
    // An id the catalog no longer names: the job was already enqueued under an obligation that existed
    // when the document was issued, so it still runs (in-flight job data from before #768 included).
    // Only an obligation the catalog still carries is re-classified.
    const needsOperation = Boolean(payment) || ownObligations.some(needsOperationFacts);
    const operation = needsOperation
      ? await loadDeclarationOperation({
          companyId: data.companyId,
          typeId: data.typeId,
          documentId: data.documentId,
          kind: payment ? 'payment' : 'invoice',
          payment: payment
            ? { amountMinor: payment.documentAmountMinor, paidAt: paymentDay(payment.paidAt) }
            : undefined,
        })
      : undefined;
    if (operation?.lineNatures) declaredInvoice.lineNatures = operation.lineNatures;
    // Rates and amounts are only known once the invoice is priced, so the checks that read them run
    // here and never at enqueue time.
    const pricedOperation = operation
      ? {
          ...operation,
          lineVatRatePercents: declaredInvoice.lines.map((line) => line.vatRatePercent),
          lineNetAmounts: declaredInvoice.lines.map((line) => line.netAmount),
        }
      : undefined;

    const verdicts = ownObligations.map((obligation) => ({
      obligation,
      verdict: classifyObligation(obligation, pricedOperation),
    }));
    if (ownObligations.length > 0 && !verdicts.some(({ verdict }) => verdict.status === 'in')) {
      const undetermined = verdicts.find(({ verdict }) => verdict.status === 'undetermined');
      const delivered = undetermined && isDeliveredCopy(undetermined.obligation, document.channelProviderId);
      if (undetermined?.verdict.status === 'undetermined' && !delivered) {
        const journaled = await this.journalSynthetic(
          data,
          REPORT_BLOCKED_STATUS_CODE,
          undetermined.verdict.reason,
        );
        return { journaled };
      }
      if (!delivered) {
        // A retry must end on an answer, or the line would stay "retried" forever.
        const out = verdicts.find(({ verdict }) => verdict.status === 'out')?.verdict;
        if (!data.attempt || out?.status !== 'out') return { journaled: 0 };
        return { journaled: await this.journalSynthetic(data, REPORT_NOT_REQUIRED_STATUS_CODE, out.reason) };
      }
    }

    const flow = coveringChannelOf(verdicts, data.providerId)?.flow;
    if (flow) {
      declaredInvoice.flow = flow;
      if (operation) declaredInvoice.vatOnCollection = operation.vatOnCollection;
    }

    let result: DeclarationResult;
    try {
      result = payment
        ? await this.declarePayment(provider, data, declaredInvoice, payment, {
            lifecycleStatus: lifecycleStatusOf(verdicts, data.providerId),
            deposit: {
              transportId: document.channelProviderId ?? null,
              reference: document.transportRef ?? null,
            },
          })
        : await provider.declare(data.companyId, declaredInvoice);
    } catch (error) {
      if (error instanceof ChannelNotConnectedError) {
        const message = error.message;
        this.logger.warn(
          `Declaration for document ${data.documentId} ("${data.providerId}") blocked: ${message}`,
        );
        return { journaled: await this.journalSynthetic(data, REPORT_BLOCKED_STATUS_CODE, message) };
      }
      // Any other failure propagates — see this method's own header.
      throw error;
    }

    assertNonEmptyDeclarationResult(result, data.providerId);

    const journaled = await createAuthorityEvents(
      data.companyId,
      data.documentId,
      data.providerId,
      [result],
      declarationSubjectKey(data.paymentId),
    );
    const subject = data.paymentId ? ` payment ${data.paymentId}` : '';
    if (journaled > 0) {
      this.logger.log(
        `Declaration for document ${data.documentId}${subject} ("${data.providerId}") journaled: ` +
          `statusCode="${result.statusCode}", authorityId="${result.authorityId}" ` +
          `(${declarationReferenceKindOf(result)}).`,
      );
    } else {
      this.logger.warn(
        `Declaration for document ${data.documentId}${subject} ("${data.providerId}") was accepted by ` +
          `the provider (statusCode="${result.statusCode}", authorityId="${result.authorityId}") but ` +
          'NOT journaled: an identical row already exists.',
      );
    }
    // Same "only on a genuinely new row" rule as the "blocked" branch above.
    if (journaled > 0) {
      await announceAuthorityEvent(this.eventsPublisher, this.webhookDispatcher, {
        companyId: data.companyId,
        typeId: data.typeId,
        documentId: data.documentId,
        providerId: data.providerId,
        statusCode: result.statusCode,
      });
    }
    return { journaled };
  }

  /**
   * Journals a synthetic verdict this runner reaches on its own: `report:blocked` (missing credential,
   * or the classifier could not establish the operation) or `report:failed` (every retry spent). Only
   * a genuinely new row publishes: 'report:failed' is a terminal conformity-panel-worthy verdict too.
   */
  private async journalSynthetic(data: ReportJobData, statusCode: string, reason: string): Promise<number> {
    const journaled = await journalSyntheticEvent(
      data.companyId,
      data.documentId,
      data.providerId,
      statusCode,
      reason,
      undefined,
      declarationSubjectKey(data.paymentId),
      ...(data.attempt ? [{ attempt: data.attempt }] : []),
    );
    if (journaled > 0) {
      await announceAuthorityEvent(this.eventsPublisher, this.webhookDispatcher, {
        companyId: data.companyId,
        typeId: data.typeId,
        documentId: data.documentId,
        providerId: data.providerId,
        statusCode,
      });
    }
    return journaled;
  }

  private async isReversed(data: ReportJobData): Promise<boolean> {
    const reversal = await prisma.documentPayment.findFirst({
      where: { companyId: data.companyId, reversesPaymentId: data.paymentId },
      select: { id: true },
    });
    return reversal !== null;
  }

  private async declarePayment(
    provider: DeclarationProvider,
    data: ReportJobData,
    invoice: DeclaredInvoice,
    payment: { id: string; documentAmountMinor: number; paidAt: Date; currency: string },
    discharge: Pick<DeclaredPayment, 'lifecycleStatus' | 'deposit'>,
  ): Promise<DeclarationResult> {
    if (!provider.declarePayment) {
      throw new ChannelNotConnectedError(
        data.providerId,
        `The declaration provider "${data.providerId}" cannot declare payment data  -  nothing was ` +
          'sent. Connect a channel that declares payments, or this obligation stays blocked.',
      );
    }
    const amount = fromMinor(payment.documentAmountMinor, invoice.currency);
    const statusHistory = discharge.lifecycleStatus ? await this.statusHistoryOf(data, payment) : undefined;
    const declaredPayment: DeclaredPayment = {
      documentId: data.documentId,
      paymentId: payment.id,
      paidAt: paymentDay(payment.paidAt),
      currency: invoice.currency,
      amount,
      invoice,
      subtotals: splitPaymentByVatRate(invoice, amount),
      ...(discharge.lifecycleStatus ? { lifecycleStatus: discharge.lifecycleStatus } : {}),
      deposit: discharge.deposit,
      ...(statusHistory ? { statusHistory } : {}),
    };
    return provider.declarePayment(data.companyId, declaredPayment);
  }

  private async statusHistoryOf(
    data: ReportJobData,
    payment: { id: string; documentAmountMinor: number; paidAt: Date },
  ): Promise<NonNullable<DeclaredPayment['statusHistory']>> {
    const [events, sameAmount] = await Promise.all([
      listAuthorityEvents(data.companyId, data.documentId),
      prisma.documentPayment.findMany({
        where: {
          companyId: data.companyId,
          documentId: data.documentId,
          documentAmountMinor: payment.documentAmountMinor,
          id: { not: payment.id },
        },
      }),
    ]);
    const others = events.filter(
      (event) =>
        event.providerId === data.providerId &&
        event.statusCode === 'SUBMITTED' &&
        event.subjectKey !== '' &&
        event.subjectKey !== declarationSubjectKey(payment.id),
    );
    const journaled = new Set(others.map((event) => event.subjectKey));
    return {
      otherReferences: others.flatMap((event) => {
        const id = (event.rawPayload as { id?: unknown } | null)?.id;
        return typeof id === 'number' ? [String(id)] : [];
      }),
      undeclaredTwin: sameAmount.some(
        (other) => paymentDay(other.paidAt) === paymentDay(payment.paidAt) && !journaled.has(other.id),
      ),
    };
  }

  /**
   * What a document is priced from, and what it corrects (issue #501). An invoice is priced from its
   * own descriptor and data. A credit note owns no amounts and no client: it is priced, and takes its
   * buyer, from the invoice it corrects, through `formats/credit-note-source.ts`, the one resolution
   * its e-invoicing export already uses, so the declared total is to the cent the amount settlement
   * subtracts from that invoice. A credit note that corrects no invoice cannot be declared at all:
   * it has no buyer, and the declaration must identify the corrected document (Decreto-Lei
   * n.º 198/2012, art. 3.º n.º 4 n), « Identificação do documento retificado »). That, and every
   * refusal `resolveCreditNoteFormatSource` makes (a corrected invoice with no number, no corrected
   * line left on it), becomes `UndeclarableDocumentError`, which propagates like any other failure:
   * retried, then journaled `report:failed` with its message.
   */
  private async resolvePricingSource(
    data: ReportJobData,
    document: { data: unknown; linePriceRoundedFirst?: boolean },
  ): Promise<{
    descriptor: DocumentTypeDescriptor;
    pricingData?: Record<string, unknown>;
    linePriceRoundedFirst?: boolean;
    correctedInvoice?: DeclaredInvoice['correctedInvoice'];
  }> {
    if (data.typeId !== 'credit-note') {
      return { descriptor: this.typeRegistry.resolve(data.typeId) };
    }

    const noteData = (document.data ?? {}) as Record<string, unknown>;
    if (typeof noteData.invoice !== 'string' || !noteData.invoice.trim()) {
      throw new UndeclarableDocumentError(
        `Refusing to declare credit note ${data.documentId}: it corrects no invoice. A declared ` +
          'correcting document must identify the document it corrects (Decreto-Lei n.º 198/2012, art. ' +
          '3.º n.º 4 n)), and a credit note takes its buyer from that invoice, so there is nothing ' +
          'lawful to declare.',
      );
    }

    let source: Awaited<ReturnType<typeof resolveCreditNoteFormatSource>>;
    try {
      source = await resolveCreditNoteFormatSource(data.companyId, {
        data: noteData,
        linePriceRoundedFirst: document.linePriceRoundedFirst,
      });
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw new UndeclarableDocumentError(
          `Refusing to declare credit note ${data.documentId}: ${error.message}`,
        );
      }
      throw error;
    }
    if (!source.correctedInvoice) {
      throw new UndeclarableDocumentError(
        `Refusing to declare credit note ${data.documentId}: it has no corrected invoice to identify.`,
      );
    }
    return {
      descriptor: source.pricingDescriptor,
      pricingData: source.pricingData,
      linePriceRoundedFirst: source.linePriceRoundedFirst,
      correctedInvoice: {
        number: source.correctedInvoice.displayNumber,
        issueDate: source.correctedInvoice.issueDate,
      },
    };
  }

  /**
   * Called ONCE, from `queue/processors/document-action.processor.ts`'s own `onFailed` hook, after
   * BullMQ has exhausted every retry for a report job whose `runReport` attempt(s) threw something
   * other than `ChannelNotConnectedError` (that case is already handled, immediately, inside
   * `runReport` itself — it never reaches here). NEVER throws — the exact same "belt and suspenders"
   * discipline `archive/archive-on-send.ts`'s own compensating write and
   * `conformity/conformity-sweep-runner.ts#runPoll`'s own fallback journal both hold: whatever went
   * wrong already happened (every retry is genuinely spent), and recording THAT fact must never
   * itself crash the worker process.
   */
  async recordTerminalFailure(data: ReportJobData, error: Error): Promise<void> {
    try {
      await this.journalSynthetic(data, REPORT_FAILED_STATUS_CODE, error.message);
      this.logger.error(
        `Declaration for document ${data.documentId} ("${data.providerId}") failed permanently after ` +
          `every retry: ${error.message}`,
      );
    } catch (journalError) {
      this.logger.error(
        `Could not even journal report:failed for document ${data.documentId} ("${data.providerId}") — ` +
          `original failure: ${error.message}; journaling failure: ` +
          `${journalError instanceof Error ? journalError.message : String(journalError)}`,
      );
    }
  }
}
