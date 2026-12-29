import { appOrigin } from '@/utils/app-origin';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { MailTemplateType, WebhookEvent } from '../../../../prisma/generated/prisma/client';

import { MailService } from '@/mail/mail.service';
import {
  buildOtpEmailParts,
  buildSignatureRequestEmailParts,
  resolveSystemEmailTemplate,
  SystemEmailFamily,
  systemEmailFamilyLabel,
} from '@/mail/system-email-templates';
import { logger } from '@/logger/logger.service';
import prisma from '@/prisma/prisma.service';
import { resolveRecipientLanguage } from '@/modules/documents/rendering/language/resolve-recipient-language';
import { RenderLanguage } from '@/modules/documents/rendering/language/supported-languages';

import { DocumentEmailTemplate } from '../descriptors/types';
import { renderEmailTemplate } from '../actions/email-template';

import { createESignatureAcceptanceArchive, ESignatureAcceptanceManifest } from '../archive/persistence';
import { readArchivedArtifact } from '../archive/storage';
import { findOwnedDocument, updateDocumentStatus } from '../persistence';
import {
  computeQuoteOptionTotals,
  deriveQuoteOptions,
  isQuoteWithOptions,
  resolveChosenOption,
} from '../options/quote-options';
import { DOCUMENT_WEBHOOK_EMITTER, DocumentWebhookEmitter } from '../queue/document-webhooks';
import { dispatchDocumentWebhookSafely } from '../queue/dispatch-document-webhook';
import { generateOtpCode, hashOtpCode, otpCodeMatches } from '@/lib/otp';
import { hashDocumentData } from '../archive/document-data-hash';
import { generateSignatureToken, hashSignatureToken } from './signature-token';
import {
  DOCUMENT_CHANGED_CODE,
  DOCUMENT_CHANGED_MESSAGE,
  isBoundVersionCurrent,
  resolveCurrentDeliveredVersion,
} from './signed-version';
import {
  createSignatureForDocument,
  findSignatureByTokenHash,
  markSignatureSigned,
  mintOtpChallenge,
  recordFailedAttempt,
  SignatureRecord,
} from './signature.persistence';
import { totalsRuleOf, ComputeTotalsOptions } from '../totals/compute-totals';

/**
 * The hardened, dynamic replacement for the removed `modules/signatures/` module (git tag
 * `avant-refonte-documents`) — see schema.prisma's own `Signature` model header for the full "why"
 * and the exact vulnerability (GHSA-vhjw-gwc5-pjfp) this closes. Two entirely different callers use
 * this one class, on the SAME split `ShareLinksService` already establishes for its own two halves:
 *
 *  - `requestSignature` — the effect of the "request-signature" ActionRegistry action
 *    (`actions/request-signature.ts`). Called ONLY after `DocumentsService.runAction` has already run
 *    every one of its four gates (country policy, status, implementation, validation) — this method
 *    trusts `companyId`/`typeId`/`documentId` completely, the same trust `registerRequestDepositAction`
 *    places in its own `ctx`.
 *  - `resolvePublicSignature` / `requestOtp` / `verifyAndSign` — the PUBLIC flow
 *    (`public/public-signatures.controller.ts`, `@Public()`, no `companyId` known up front at all).
 *    Every one of these three starts by resolving the raw token through `resolveActiveOrThrow`, which
 *    is also where "unknown token" / "locked" / "already signed" collapse into ONE indistinguishable
 *    refusal — see that method's own header.
 *
 * ## The brute-force guarantee, precisely
 *
 * Over the ENTIRE LIFETIME of one `Signature` row, an attacker gets at most `MAX_FAILED_ATTEMPTS`
 * (`lib/otp.ts`) guesses against a code space of `OTP_CODE_SPACE` - `lib/otp.spec.ts`'s own "the
 * guarantee" test recomputes that fraction from the two exported constants directly, so widening the
 * budget or narrowing the code space fails CI. `MAX_OTP_MINTS` (this folder's `otp.ts`) bounds how
 * many times a fresh code may be minted at all, but NEVER resets or grows that lifetime attempt budget
 * - see `signature.persistence.ts`'s own `recordFailedAttempt`/`mintOtpChallenge` headers for exactly how
 * both are enforced atomically against concurrent requests.
 *
 * ## Why every failure mode collapses to ONE message
 *
 * `GENERIC_BLOCK_MESSAGE` is returned, verbatim, for an unknown token, a locked one, an
 * already-signed one, an expired-or-never-minted OTP, and a wrong OTP code — five genuinely different
 * server-side facts, one indistinguishable client-side outcome. This is not merely tidiness: a
 * DISTINCT message per case would hand an attacker a free oracle (e.g. "is THIS specific 8-digit
 * guess wrong, or is the whole request already dead?" — precisely the kind of side channel a 5-guess
 * budget is supposed to make worthless to even try mapping out). `RESEND_CAP_MESSAGE` is
 * deliberately a SEPARATE, distinct message: reaching the resend cap is a fact about throttling a
 * still-perfectly-valid, active request, not a signal about which of 10^8 codes is correct — telling
 * a legitimate user "you've already requested the maximum number of codes" leaks nothing brute-forceable.
 */
const GENERIC_BLOCK_MESSAGE = 'This signature request is invalid, expired, or already used.';
const RESEND_CAP_MESSAGE = 'The maximum number of verification codes has already been sent for this request.';

export interface PublicSignatureView {
  typeId: string;
  /** The document's own frozen display number (numbering/format-number.ts) — null only for a record
   *  whose numbering somehow never took (see request-deposit.ts's own comment on the identical,
   *  never-really-exercised fallback); "request-signature" is only ever available once a quote is
   *  "sent", by which point it is always numbered (quote.descriptor.ts's own `numbering.onEnterStatus`). */
  displayNumber: string | null;
  /**
   * Issue #373 ("quotes with options") - this quote's own 2+ options and each one's OWN total, so the
   * signer can actually see what they are choosing between before picking one; null for a quote with
   * fewer than two options (nothing to choose, the ordinary single-total case this page shows exactly
   * as before this feature existed). Issue #477: computed off the `data` this request was BOUND to
   * (`Signature.documentData`), never the live document, so the options listed are always the ones
   * printed on the PDF this same page shows.
   */
  options:
    | { name: string; currency: string | null; netMinor: number; vatMinor: number; grossMinor: number }[]
    | null;
  /**
   * Issue #477 - true once the document has changed since this request was sent (see
   * `signed-version.ts` for exactly what counts), or for a request created before version binding
   * existed. The page then shows why the link can no longer be used instead of the signing form;
   * every write path (`requestOtp`, `verifyAndSign`) refuses on its own regardless of what the page
   * does with this flag.
   */
  changed: boolean;
  /** Issue #477 - the delivered version this request is bound to; null only for an unbound legacy row. */
  version: { archiveId: string; contentHash: string } | null;
}

export interface PublicSignatureDocument {
  bytes: Buffer;
  typeId: string;
  documentId: string;
}

/** Issue #477 - the refusal every public entry point gives for a request whose document changed. A
 *  409 (the document moved on, the same vocabulary `markSigned`'s status guard already uses), with a
 *  stable `code` the page matches on. Not an oracle in the sense this class's own header warns about:
 *  it only ever reaches a caller who holds a live, 256-bit token, and says nothing about the OTP. */
function documentChangedError(): ConflictException {
  return new ConflictException({ message: DOCUMENT_CHANGED_MESSAGE, code: DOCUMENT_CHANGED_CODE });
}

/**
 * The NARROW slice of `ClientsService` this file actually needs — injected through a Nest DI TOKEN
 * (`CLIENT_CONTACT_LOOKUP`), never the concrete `ClientsService` class, for the EXACT reason
 * `queue/document-webhooks.ts`'s own `DOCUMENT_WEBHOOK_EMITTER` header documents: `ClientsService`
 * (`modules/clients/clients.service.ts`) imports `WebhookDispatcherService` directly, which chains
 * into `webhooks.service.ts` → `drivers/discord.driver.ts` → `@teever/ez-hook`, the pure-ESM package
 * ts-jest cannot compile (the known "`ClientsModule` inimportable sous ts-jest" limit).
 * `quote-actions.ts`'s own `QuoteActionDeps.clientsService: ClientsService` gets away with importing
 * the concrete class because it is a BARE INTERFACE FIELD (erased entirely at compile time, no
 * decorator ever forces it to survive as a real value) — but THIS class is `@Injectable()`, and a
 * constructor parameter typed as the concrete class on a decorated class forces
 * `emitDecoratorMetadata` to embed a REAL reference to `ClientsService` in the compiled output,
 * which is exactly what would drag the whole chain into every spec that constructs a real
 * `SignaturesService` (`signatures.service.spec.ts`). A `Symbol` token and a locally-declared
 * interface have no such problem: `documents-core.module.ts` maps this token to the real
 * `ClientsService` with `useExisting` — the identical pattern `DOCUMENT_WEBHOOK_EMITTER` already
 * uses for `WebhookDispatcherService`.
 */
export const CLIENT_CONTACT_LOOKUP = Symbol('CLIENT_CONTACT_LOOKUP');

export interface ClientContactLookup {
  getClientById(
    companyId: string,
    id: string,
  ): Promise<{ contactEmail?: string | null; language?: string | null } | null>;
}

@Injectable()
export class SignaturesService {
  constructor(
    @Inject(CLIENT_CONTACT_LOOKUP) private readonly clientsService: ClientContactLookup,
    private readonly mailService: MailService,
    @Inject(DOCUMENT_WEBHOOK_EMITTER) private readonly webhooks: DocumentWebhookEmitter,
    // Issue #477 removed the fourth dependency this constructor had, `DocumentsService` (injected
    // through a `forwardRef` to break an ACTION_REGISTRY -> SignaturesService -> DocumentsService ->
    // ACTION_REGISTRY cycle): its one use was `getPublicDocument` rendering the PDF, which now reads
    // the bound DELIVERY archive instead and never renders.
  ) {}

  /**
   * The "request-signature" action's own effect — mints a fresh link, persists ONLY its hash
   * (`createSignatureForDocument`), and emails the client the RAW token embedded in a URL
   * (`${APP_URL}/signature/${token}`), NEVER the `Signature` row's own `id` (schema.prisma's own
   * header: that conflation was the removed module's actual break). Deactivates any previously active
   * request for the same document first — see `signature.persistence.ts`'s own header.
   */
  async requestSignature(
    companyId: string,
    typeId: string,
    documentId: string,
  ): Promise<{ message: string }> {
    const document = await findOwnedDocument(companyId, typeId, documentId);
    const data = (document.data ?? {}) as Record<string, unknown>;
    const client = await this.resolveSignerContact(companyId, data);

    if (!client?.contactEmail) {
      throw new BadRequestException(
        `Cannot request a signature for ${typeId} "${documentId}" — its client has no contact email on file.`,
      );
    }

    // Issue #477 - bind this request to the exact version the client was sent BEFORE anything is
    // minted or mailed. Both paths that create a request (the "request-signature" action and the
    // client portal's `requestQuoteSignature`) reach this one method, and neither archives anything
    // itself: the PDF is archived by the quote's own "send" (`archive/archive-on-send.ts`), and a
    // request with no archived version to bind to is refused with the reason rather than bound to a
    // fresh render the client never received.
    const resolution = await resolveCurrentDeliveredVersion(companyId, document);
    if (!resolution.found) {
      throw new ConflictException(
        `Cannot request a signature for ${typeId} "${documentId}": ${resolution.reason}`,
      );
    }

    const { token, tokenHash } = generateSignatureToken();
    const signature = await createSignatureForDocument({
      companyId,
      typeId,
      documentId,
      tokenHash,
      version: {
        deliveryArchiveId: resolution.version.archiveId,
        deliveryContentHash: resolution.version.contentHash,
        documentData: data,
        documentDataHash: hashDocumentData(data),
      },
    });

    await this.sendSignatureRequestEmail({
      companyId,
      signatureId: signature.id,
      token,
      recipient: client.contactEmail,
      // Same `Client.language` → `Company.language` → 'en' chain the document's own send email
      // already resolves (`rendering/render-instance-pdf.ts`) — the client who receives a "sign this"
      // link now reads it in the SAME language their quote itself was rendered in.
      language: resolveRecipientLanguage(client.language, await this.resolveCompanyLanguage(companyId)),
      displayNumber: document.displayNumber ?? document.id,
    });

    return { message: `Signature request sent to ${client.contactEmail}.` };
  }

  /** The page's own "who/what am I signing" view — see `resolveActiveOrThrow` for why an
   *  invalid/locked/signed token refuses here exactly like it does everywhere else in this class. */
  async resolvePublicSignature(token: string): Promise<PublicSignatureView> {
    const row = await this.resolveActiveOrThrow(token);
    const document = await findOwnedDocument(row.companyId, row.typeId, row.documentId).catch((error) => {
      // Only a deleted document reads as changed; a failing database must surface as an error.
      if (error instanceof NotFoundException) return null;
      throw error;
    });
    const changed = !document || !(await isBoundVersionCurrent(row, document.data));
    // Issue #477: the BOUND data, never `document.data` - see `PublicSignatureView.options`.
    const data = (row.documentData ?? {}) as Record<string, unknown>;
    // Review point #4 ("option mode is not restricted to quotes") - `request-signature` is only ever
    // registered for typeId "quote" (`actions/request-signature.ts`), so `row.typeId` is always
    // "quote" in practice, but this method never trusted that alone anywhere else in this class either
    // (see `resolveActiveOrThrow`'s own header) - `isQuoteWithOptions` makes the gate explicit rather
    // than implicit in how the row was created.
    const rule = totalsRuleOf(document ?? {});
    const perOption = isQuoteWithOptions(row.typeId, data) ? computeQuoteOptionTotals(data, rule) : null;
    return {
      typeId: row.typeId,
      displayNumber: document?.displayNumber ?? null,
      options:
        perOption?.map((entry) => ({
          name: entry.option,
          currency: entry.totals.currency,
          netMinor: entry.totals.netMinor,
          vatMinor: entry.totals.vatMinor,
          grossMinor: entry.totals.grossMinor,
        })) ?? null,
      changed,
      version:
        row.deliveryArchiveId && row.deliveryContentHash
          ? { archiveId: row.deliveryArchiveId, contentHash: row.deliveryContentHash }
          : null,
    };
  }

  /**
   * The document a signer reviews before verifying an OTP. Issue #477: the PDF the client was SENT,
   * read straight from the DELIVERY archive this request is bound to (`Signature.deliveryArchiveId`),
   * byte for byte, on every call. Never a render: a fresh render reflects the document as it is now,
   * which is exactly what a signature must not silently follow.
   *
   * A row created before the binding existed is refused like a changed document (it has no version
   * to show). Bytes that are no longer readable from storage are a hard error, never replaced by a
   * render: serving something other than the bound version would break the one promise this page
   * makes, and an operator-caused loss of archived bytes has to surface rather than be papered over.
   */
  async getPublicDocument(token: string): Promise<PublicSignatureDocument> {
    const row = await this.resolveActiveOrThrow(token);
    if (!row.deliveryArchiveId) {
      throw documentChangedError();
    }

    const archive = await prisma.documentArchive.findFirst({
      where: { id: row.deliveryArchiveId, companyId: row.companyId, documentId: row.documentId },
      select: { uri: true },
    });
    const bytes = archive ? await readArchivedArtifact(archive.uri, 'pdf', 'application/pdf') : null;
    if (!bytes) {
      logger.error('The delivered PDF a signature request is bound to is unreadable from storage', {
        category: 'documents',
        companyId: row.companyId,
        details: { signatureId: row.id, deliveryArchiveId: row.deliveryArchiveId },
      });
      throw new ConflictException(
        'The document this signature request refers to is no longer available. Ask the sender for a new signature link.',
      );
    }
    return { bytes, typeId: row.typeId, documentId: row.documentId };
  }

  /**
   * Mints and emails a fresh OTP — throttled to `MAX_OTP_MINTS` mints per signature, EVER (see
   * `otp.ts`'s own header: this never widens the lifetime attempt budget, only how many times a code
   * may be freshly issued). `@nestjs/throttler`'s per-IP limit on this same route
   * (`public-signatures.controller.ts`) is defense in depth on TOP of this — this per-row cap is what
   * actually bounds it regardless of how many IPs an attacker has.
   */
  async requestOtp(token: string): Promise<{ message: string }> {
    const row = await this.resolveActiveOrThrow(token);
    // Issue #477 - no code is ever mailed for a request that can no longer be signed.
    await this.assertBoundVersionCurrent(row);
    const code = generateOtpCode();
    const { minted } = await mintOtpChallenge(row.id, hashOtpCode(code));
    if (!minted) {
      throw new BadRequestException(RESEND_CAP_MESSAGE);
    }
    await this.sendOtpEmail(row, code);
    return { message: 'Verification code sent.' };
  }

  /**
   * Verifies a submitted code and, on success, actually signs the document — see this class's own
   * header, "The brute-force guarantee" and "Why every failure mode collapses to ONE message", for
   * the two things this method exists to hold. A code is "live" only while `otpCodeHash` is set AND
   * `otpExpiresAt` is still in the future — a code that was never minted, or has gone stale, can never
   * match, REGARDLESS of what is typed, which is why `codeIsLive` is checked before ever touching
   * `otpCodeMatches` at all (no digest comparison is even meaningful against a hash that no longer
   * represents "the current, live challenge").
   */
  async verifyAndSign(
    token: string,
    submittedCode: string,
    option?: string,
  ): Promise<{ message: string; signedAt: string }> {
    const row = await this.resolveActiveOrThrow(token);

    // Issue #477 - checked BEFORE the code, so a signer whose quote changed while they held a code
    // is told why, and never burns one of their lifetime attempts on a request that can no longer
    // succeed anyway. `markSigned` checks again right before its write (the document can change in
    // between); this first check is for the signer's sake, the second one is the guarantee.
    await this.assertBoundVersionCurrent(row);

    const codeIsLive = !!row.otpCodeHash && !!row.otpExpiresAt && row.otpExpiresAt.getTime() > Date.now();
    const matches = codeIsLive && otpCodeMatches(submittedCode ?? '', row.otpCodeHash as string);

    if (!matches) {
      // Every non-succeeding call against a resolvable, still-active row consumes one lifetime
      // attempt — whether the code was merely wrong, expired, or never minted at all. Folding all
      // three into the SAME counter keeps the guarantee this class's own header states simple to
      // both prove and test: "AT MOST MAX_FAILED_ATTEMPTS non-succeeding calls, ever" — not a
      // narrower claim that quietly excludes whichever of those three reasons someone forgot to wire
      // the counter up for.
      await recordFailedAttempt(row.id);
      throw new BadRequestException(GENERIC_BLOCK_MESSAGE);
    }

    // Issue #373 ("quotes with options") - the OTP itself never fails on a bad option choice (that
    // would leak a distinguishable outcome through the deliberately-generic OTP failure path, exactly
    // the oracle this class's own header warns against); the choice is validated separately, AFTER the
    // code has already proven this caller genuinely holds the signing right, against the document's
    // own CURRENT options (see `markSigned`) - `resolveChosenOption` throws a plain, named 400 here, never the generic
    // block message, because "wrong/missing option" is not a brute-forceable secret the way the OTP
    // code is. Nothing above this point ran yet when that throw happens (it is inside `markSigned`,
    // called below) - in particular `recordFailedAttempt` never runs for it, so the OTP this caller
    // just proved live stays live: a client refused for THIS reason can retry with the SAME code once
    // it picks a valid option (`resolveChosenOption`'s own `OPTION_NO_LONGER_VALID_CODE` is what the
    // frontend matches on to know to offer that retry instead of just repeating the stale choice).
    //
    // `signedAt` is the persisted timestamp (`markSignatureSigned`'s own write), echoed back so the
    // public page can show the client WHEN their signature was recorded — the same instant the
    // signature row carries, never a clock the browser read for itself.
    const signedAt = await this.markSigned(row, option);
    return { message: 'Document signed.', signedAt: signedAt.toISOString() };
  }

  /** Issue #477 - refuses (409, `DOCUMENT_CHANGED_CODE`) a request whose document changed since it
   *  was sent, or that was never bound to a version. See `signed-version.ts`. */
  private async assertBoundVersionCurrent(row: SignatureRecord): Promise<void> {
    const document = await findOwnedDocument(row.companyId, row.typeId, row.documentId);
    if (!(await isBoundVersionCurrent(row, document.data))) {
      throw documentChangedError();
    }
  }

  /**
   * Collapses "unknown token" / "already locked" / "already signed" / "no longer active" into the
   * SAME refusal, via the SAME single query, for every public entry point - see this class's own
   * header, "Why every failure mode collapses to ONE message". `isActive` alone already catches the
   * lock (schema.prisma's own `Signature.lockedAt` header: both are set on the same write) and a
   * superseded-by-a-fresh-request row; `signedAt` is checked too, defensively, even though a
   * successful sign also flips `isActive` to false on the same write (`markSignatureSigned`) - two
   * independent reasons for the SAME conclusion, not one relying on the other never regressing.
   */
  private async resolveActiveOrThrow(token: string): Promise<SignatureRecord> {
    const row = await findSignatureByTokenHash(hashSignatureToken(token));
    if (!row?.isActive || row.lockedAt || row.signedAt) {
      throw new BadRequestException(GENERIC_BLOCK_MESSAGE);
    }
    return row;
  }

  /** The client a signature request goes to: the one the document's own `data.client` names, read
   *  fresh on every call (see `sendOtpEmail`'s header for why). `null` when the document names none;
   *  each caller keeps its own refusal, and the two messages differ on purpose. */
  private async resolveSignerContact(companyId: string, data: Record<string, unknown>) {
    const clientId = typeof data.client === 'string' ? data.client : undefined;
    return clientId ? this.clientsService.getClientById(companyId, clientId) : null;
  }

  /**
   * The terminal write on a successful verification — deliberately OUTSIDE `DocumentsService.
   * runAction`/`ActionRegistry` (there is no authenticated caller here to run it as): a defensive,
   * hand-checked status guard plays the role `checkTransitionResult` plays for an ordinary action (see
   * lifecycle.ts's own header on why a handler never trusts its own precondition alone), refusing to
   * sign a document this same mechanism did not itself leave "sent" (e.g. some OTHER path moved it on
   * in the meantime) with a 409, the same status-conflict vocabulary every other action in this module
   * already uses for the identical shape of problem.
   */
  private async markSigned(row: SignatureRecord, option?: string): Promise<Date> {
    const current = await findOwnedDocument(row.companyId, row.typeId, row.documentId);
    // Issue #477 - before the status guard, so an EDITED quote (which "save-draft" also moves back to
    // "draft") reads as "the document changed", the true reason, not as a bare status conflict.
    if (!(await isBoundVersionCurrent(row, current.data))) {
      throw documentChangedError();
    }
    if (current.status !== 'sent') {
      throw new ConflictException(
        `Cannot sign a document with status "${current.status}" — it is no longer awaiting signature.`,
      );
    }

    // Issue #373 ("quotes with options"), bound by issue #477: validated against the options of the
    // version this request is BOUND to (`Signature.documentData`, the data the delivered PDF was
    // rendered from), never the live document. The check just above already proved the live data
    // still hashes to it, and the compare-and-swap below (`knownUpdatedAt`) refuses any edit landing
    // between that check and the write, so the choice recorded is always one the signer's PDF shows.
    // `undefined` for every document type other than "quote", and for a quote with fewer than two
    // options - see `resolveChosenOption`'s own header.
    const boundData = (row.documentData ?? {}) as Record<string, unknown>;
    const options = deriveQuoteOptions(boundData);
    const chosenOption = resolveChosenOption(options, option);

    // `chosenOption` travels in the SAME compare-and-swap as the status write - see
    // `updateDocumentStatus`'s own header on why this must never be a second, separate write.
    //
    // `fromStatuses: ['sent']` and `knownUpdatedAt: current.updatedAt` are BOTH load-bearing, not
    // decorative (the comment right above this used to say "SAME compare-and-swap" while actually
    // passing `undefined` here - an unconditional write that let a concurrent manual acceptance and
    // this OTP signature both read "sent" and both succeed, the SECOND one silently overwriting
    // whichever option the FIRST had just recorded). `fromStatuses` closes the status half of that
    // race; `knownUpdatedAt` closes the other half - a quote whose OPTIONS were edited (renamed,
    // removed) between the read just above and this write stays at "sent" but its `updatedAt` moves,
    // so this CAS still refuses rather than accepting a `chosenOption` that no longer names anything
    // real. Either failure throws `ConflictException` (409) from `updateDocumentStatus` itself, which
    // propagates straight out of this method BEFORE `markSignatureSigned`/the webhook/the archive
    // write below ever run - the loser of the race leaves no side effect at all, never a signature
    // marked signed for a choice that was not the one actually persisted.
    const updated = await updateDocumentStatus(row.companyId, row.typeId, row.documentId, 'signed', {
      fromStatuses: ['sent'],
      acceptedOption: chosenOption,
      knownUpdatedAt: current.updatedAt,
    });
    // The archive-side twin of the SAME fact - see `Signature.chosenOption`'s own schema comment.
    const signed = await markSignatureSigned(row.id, chosenOption);
    await this.archiveESignatureAcceptance(
      row,
      signed.signedAt ?? new Date(),
      boundData,
      chosenOption,
      totalsRuleOf(current),
    );

    await dispatchDocumentWebhookSafely(
      this.webhooks,
      WebhookEvent.DOCUMENT_SIGNED,
      row.companyId,
      row.typeId,
      updated,
      {
        failureMessage: 'Failed to dispatch a DOCUMENT_SIGNED webhook — the document was still signed',
      },
    );
    return signed.signedAt ?? new Date();
  }

  /**
   * Issue #477 - the WORM record of "this client signed THIS delivered version": an ACCEPTANCE
   * archive (`role: 'e-signature'`) naming the bound DELIVERY archive by id and content hash in its
   * own bytes, next to the signature id, the signing time and the chosen option frozen with its
   * lines and totals. Written AFTER the signature took, and never throws, for the same reason the
   * manual acceptance's own archive write never does (`actions/quote-manual-acceptance.ts`): the
   * signature is an established fact by now, a storage failure must not undo it. The `Signature` row
   * already names the same version (`deliveryArchiveId`/`deliveryContentHash`); a failure here is
   * logged as an error so the missing archive is never silent.
   */
  private async archiveESignatureAcceptance(
    row: SignatureRecord,
    signedAt: Date,
    boundData: Record<string, unknown>,
    chosenOption: string | undefined,
    rule: ComputeTotalsOptions,
  ): Promise<void> {
    try {
      if (!row.deliveryArchiveId || !row.deliveryContentHash || !row.documentDataHash) {
        throw new Error('the signature request is not bound to a delivered version');
      }
      const optionTotals = chosenOption
        ? (computeQuoteOptionTotals(boundData, rule) ?? []).find((entry) => entry.option === chosenOption)
        : undefined;
      const manifest: ESignatureAcceptanceManifest = {
        kind: 'e-signature',
        documentId: row.documentId,
        signatureId: row.id,
        signedAt: signedAt.toISOString(),
        deliveredVersion: { archiveId: row.deliveryArchiveId, contentHash: row.deliveryContentHash },
        documentDataHash: row.documentDataHash,
        ...(optionTotals
          ? {
              option: {
                name: optionTotals.option,
                lines: optionTotals.lines,
                netMinor: optionTotals.totals.netMinor,
                vatMinor: optionTotals.totals.vatMinor,
                grossMinor: optionTotals.totals.grossMinor,
                currency: optionTotals.totals.currency,
              },
            }
          : {}),
      };
      await createESignatureAcceptanceArchive({
        companyId: row.companyId,
        documentId: row.documentId,
        manifest: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
        parentArchiveId: row.deliveryArchiveId,
      });
    } catch (error) {
      logger.error('Failed to archive an e-signature acceptance - the signature itself still stands', {
        category: 'documents',
        companyId: row.companyId,
        details: {
          signatureId: row.id,
          documentId: row.documentId,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  /**
   * The company's own `MailTemplate` row for `SIGNATURE_REQUEST` when it has one, else the SHIPPED
   * default (`mail/system-email-templates.ts`) — the same "company override, else the template this
   * application ships" precedence `resolveEmailTemplate` applies to a document type. A missing row used
   * to be a hard refusal here, which was only ever safe because `company.service.ts#getCompanyInfo`
   * seeded one on every read of a company's own info; with the copy living in code instead, a company
   * with no row is an ordinary, fully functional state and a signature request can no longer be blocked
   * by a missing configuration row.
   *
   * `Company.documentEmailTemplates` is still a different mechanism, keyed by document type rather than
   * by family — see `actions/company-email-templates.ts`'s own header for which storage answers which
   * keying problem. The ENGINE below is the same one document sends use.
   */
  private async sendSignatureRequestEmail(input: {
    companyId: string;
    signatureId: string;
    token: string;
    recipient: string;
    displayNumber: string;
    language: RenderLanguage;
  }): Promise<void> {
    const appUrl = appOrigin();
    const template = await this.resolveSystemTemplate(
      MailTemplateType.SIGNATURE_REQUEST,
      input.companyId,
      input.language,
    );
    const parts = buildSignatureRequestEmailParts({
      appUrl,
      signatureUrl: `${appUrl}/signature/${input.token}`,
      signatureId: input.signatureId,
      signatureNumber: input.displayNumber,
    });

    await this.sendTemplatedMail(
      input.companyId,
      template,
      parts,
      input.recipient,
      MailTemplateType.SIGNATURE_REQUEST,
    );
  }

  /** Same mechanism as above, for `VERIFICATION_CODE`. The "XXXX-XXXX" split is purely cosmetic (easier
   *  for a human to read/type back), applied to the DISPLAYED code only — never to what is
   *  hashed/compared (`lib/otp.ts` always works on the raw 8-digit string), which is why the split happens
   *  HERE, at the one point the code becomes prose, and never upstream of `mintOtpChallenge`. Resolves
   *  the recipient fresh from `row`'s own `documentId` (rather than threading it through from
   *  `requestSignature`) so a re-armed OTP, long after the initial request, still reaches the right
   *  inbox even if the underlying `Client` row's own `contactEmail` changed in the meantime. */
  private async sendOtpEmail(row: SignatureRecord, code: string): Promise<void> {
    const document = await findOwnedDocument(row.companyId, row.typeId, row.documentId);
    const client = await this.resolveSignerContact(
      row.companyId,
      (document.data ?? {}) as Record<string, unknown>,
    );
    if (!client?.contactEmail) {
      throw new BadRequestException('Signature request has no reachable recipient.');
    }

    // Resolved fresh from THIS client (not threaded through from `requestSignature`, same reason the
    // recipient email itself is re-resolved here — see this method's own header) — a client's
    // language can change between the initial request and a re-armed OTP just as its contact email can.
    const language = resolveRecipientLanguage(
      client.language,
      await this.resolveCompanyLanguage(row.companyId),
    );
    const template = await this.resolveSystemTemplate(
      MailTemplateType.VERIFICATION_CODE,
      row.companyId,
      language,
    );

    const parts = buildOtpEmailParts({
      appUrl: appOrigin(),
      otpCode: `${code.slice(0, 4)}-${code.slice(4, 8)}`,
    });
    await this.sendTemplatedMail(
      row.companyId,
      template,
      parts,
      client.contactEmail,
      MailTemplateType.VERIFICATION_CODE,
    );
  }

  private async resolveSystemTemplate(
    family: SystemEmailFamily,
    companyId: string,
    language: RenderLanguage,
  ): Promise<DocumentEmailTemplate> {
    const override = await prisma.mailTemplate.findFirst({
      where: { type: family, companyId },
      select: { subject: true, body: true },
    });
    return resolveSystemEmailTemplate(family, override, language);
  }

  /** This company's own `Company.language` — the fallback step of `resolveRecipientLanguage`'s chain,
   *  used the same way `render-instance-pdf.ts` uses it for a document's own recipient language. */
  private async resolveCompanyLanguage(companyId: string): Promise<string | null> {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { language: true } });
    return company?.language ?? null;
  }

  /**
   * Composes and sends one system email through the SHARED engine
   * (`actions/email-template.ts#renderEmailTemplate`): `{placeholder}` interpolation, an unknown
   * placeholder left exactly as written and WARNED about rather than thrown, and both parts on the
   * wire — the html the template carries plus the text part the engine guarantees (derived from that
   * html for a customised row, which only ever stored markup).
   *
   * Warnings are logged, never raised: a typo in a company's own signature-request subject must not be
   * what prevents a signature request — or a verification code — from being delivered. That is the same
   * contract the engine documents for document sends, applied here to the two emails where failing
   * closed would be worst.
   *
   * Sends through the company → instance → named refusal cascade (`MailService#sendForCompany`) — a
   * company with its own mail server sends its signature requests and OTP codes through it, never the
   * instance's. `sendForCompany`'s own named refusal (`NO_MAIL_SERVER_CONFIGURED_MESSAGE`, a
   * `BadRequestException`) is rethrown VERBATIM below, never folded into the generic
   * "check your SMTP configuration" wrapper: it already names the actual, actionable problem (this
   * company has nothing configured, neither does the instance), and rewrapping it would hide that fact
   * from the exact caller (a company OWNER driving the public signature flow, or requesting a
   * destructive-action OTP) who needs to see it to fix it. Any OTHER failure — a real SMTP/Resend
   * provider error — still collapses to the generic message, for the same reason `sendMail` (the
   * plain, non-company-aware path) already does: the raw provider error is logged, never shown to an
   * unauthenticated public-signature caller.
   */
  private async sendTemplatedMail(
    companyId: string,
    template: DocumentEmailTemplate,
    parts: Record<string, string>,
    recipient: string,
    family: SystemEmailFamily,
  ): Promise<void> {
    const label = systemEmailFamilyLabel(family).toLowerCase();
    const { subject, body, html, warnings } = renderEmailTemplate(template, parts);

    for (const warning of warnings) {
      // Explicit, not left to the ambient context: this method's own two callers include the
      // `@Public()` signature-request flow (no active company otherwise).
      logger.warn(`System email template: ${warning}`, {
        category: 'documents',
        companyId,
        details: { family, recipient },
      });
    }

    try {
      await this.mailService.sendForCompany(companyId, {
        to: recipient,
        subject,
        text: body,
        ...(html ? { html } : {}),
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      logger.error(`Failed to send ${label} email`, {
        category: 'documents',
        companyId,
        details: { recipient, message: error instanceof Error ? error.message : String(error) },
      });
      throw new BadRequestException(`Failed to send ${label} email. Please check your SMTP configuration.`);
    }
  }
}
