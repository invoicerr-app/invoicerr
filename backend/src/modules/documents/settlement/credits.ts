import { DocumentInstanceResult } from '../actions/action-registry';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { ServerMessage, serverMessage } from '../messages/server-message';
import { listAllDocuments } from '../persistence';
import { ComputeTotalsOptions, computeDocumentTotals } from '../totals/compute-totals';
import { linkedCreditNotePricingData } from '../totals/linked-credit-note';
import { SettlementCreditInput } from './compute-settlement';

/**
 * WHICH credit notes reduce WHAT a document owes, and by HOW MUCH — the resolution step
 * compute-settlement.ts's own header points to (credit matching).
 *
 * Unlike settlement/payments.ts (a fully generic mechanism: `DocumentPayment` hangs off ANY document
 * type via a bare `documentId` FK, no type name anywhere in that file), a "credit" is NOT generic
 * today: the only document type that can ever reduce another document's claim is "credit-note", and
 * the only thing it can ever correct is an "invoice" — credit-note.descriptor.ts's own `invoice`
 * field is a SINGLE-target `reference`, not a set of possible correctable types. This file is
 * therefore, deliberately, exactly as invoice/credit-note-specific as actions/invoice-actions.ts and
 * contributions/credit-note-contributions.ts already are (see their own headers for the identical
 * "this file already names its type, so hardcoding it here costs nothing" reasoning) —
 * `resolveCreditsForDocument` below is the one function that decides "invoice" is, today, the only
 * correctable type; extending that to a second one later only touches this file.
 */

/** One credit note counted (or named in a warning) against a document — mirrors the shape
 *  `DocumentPaymentResult` (settlement/payments.ts) gives a payment, so the frontend can render both
 *  lists the same way without inventing a second convention. */
export interface DocumentCreditResult {
  id: string;
  /** The credit note's own `displayNumber` — always null today, since credit-note.descriptor.ts
   *  declares no `numbering` at all yet (see that file's own comment on why none is added) — kept
   *  as a field regardless, exactly like `DocumentPaymentResult` already anticipates
   *  facts a payment doesn't have yet, so numbering a credit note later needs no shape change here. */
  displayNumber: string | null;
  amountMinor: number;
  currency: string;
}

export interface CreditsForDocument {
  credits: DocumentCreditResult[];
  /**
   * A translatable message, same convention as `DocumentTotals.warnings`.
   *
   * "A credit note follows the same rule as its invoice" — previously, a credit
   * note whose OWN `currency` field differed from the invoice's was EXCLUDED here entirely (never
   * counted, never converted) on the theory that it needed the SAME dated-rate conversion a foreign
   * payment does. It does not: `computeCreditedAmountMinor` below computes the credited GROSS amount
   * FROM the corrected INVOICE's own priced lines (`invoiceData`, never `noteData`) — the number is
   * therefore ALREADY, unavoidably, in the invoice's own currency, regardless of what currency the
   * credit note document itself declares for its own `currency` field. Applying an exchange rate to
   * it would not be "the same rule as its invoice", it would be a BUG: rescaling a number that was
   * never denominated in the note's own currency to begin with (the note's `currency` field is
   * cosmetic here — nothing on this type ever prices anything independently, unlike an invoice's own
   * `lines`). "The same rule as its invoice" is satisfied more literally than a conversion ever could:
   * the invoice's own currency governs, unconditionally — a mismatched note's own currency label is
   * still named here (never silently hidden — a genuinely confusing data entry, worth a reader's
   * attention), but no longer excludes the credit from the arithmetic. A draft credit note still
   * produces no warning at all: an unfinished document is an ordinary, expected state, not a data
   * problem worth flagging the way a currency-label mismatch is.
   */
  warnings: ServerMessage[];
}

/**
 * The credited amount for ONE credit note — the GROSS/TTC of ONLY the invoice lines it actually
 * corrects (`correctedLines`), computed with the INVOICE's OWN descriptor. Deliberately NOT
 * `computeDocumentTotals(creditNoteDescriptor, creditNoteData)`: `correctedLines` is a 'rowSelection'
 * (a POINTER into the invoice's `lines`, see row-selection/row-selection.ts), never a fresh table of
 * amounts, so that call would still see nothing to sum FOR THIS CORRECTION regardless of what the
 * credit note's own `lines` field (credit-note.descriptor.ts's own FREE shape) might separately hold
 * — this function is only ever called for a LINKED credit note (`resolveCreditsForDocument`/
 * `creditsForInvoiceFromNotes` below only ever match a note against an `invoiceId`, which a FREE note
 * never has), and a linked note's own `lines` is always empty by construction
 * (credit-note-actions.ts's own `assertCreditNoteAmountSourceIsUnambiguous` refuses the two ever being
 * set together) — so the generic call would yield zero here regardless, never the right number to use.
 *
 * GROSS, not NET: the invoice owes its GROSS/TTC total (compute-settlement.ts's own
 * `totalGrossMinor`), so a credit note correcting part of it must withdraw the same kind of amount
 * — a credit that only removed the NET part of a line would leave its VAT still, wrongly, owed.
 */
function computeCreditedAmountMinor(
  invoiceDescriptor: DocumentTypeDescriptor,
  invoiceData: Record<string, unknown>,
  noteData: Record<string, unknown>,
  // The INVOICE's rule, so a full credit note settles its invoice to exactly zero.
  invoiceRule: ComputeTotalsOptions,
): number {
  // Issue #507: the selection and the pricing data are `totals/linked-credit-note.ts`'s, the same
  // object the credit note's own PDF, email, totals card, list row and XML are priced from.
  return computeDocumentTotals(
    invoiceDescriptor,
    linkedCreditNotePricingData(noteData, invoiceData),
    invoiceRule,
  ).grossMinor;
}

/**
 * Every "credit-note" instance for the company, EVERY status — the status filter (only "sent"
 * counts) lives in `creditsForInvoiceFromNotes` below, not here, so that rule is a plain, pure,
 * directly-testable predicate rather than baked into a Prisma `where` clause nothing can unit-test
 * without a database. No indexed column to filter `data.invoice` by either (a credit note's target
 * lives inside its JSON `data`, same as every other document field) — the same "query by
 * companyId+typeId, filter the JSON in memory" convention this module's own
 * credit-note-contributions.ts (`resolveInvoiceLabel`) already uses.
 */
async function listCreditNotes(companyId: string): Promise<DocumentInstanceResult[]> {
  // EVERY credit note, paged until exhausted — never a capped page. This list is matched against
  // invoices by `data.invoice` afterwards, so a note left unread is a credit that never reduces the
  // invoice it corrects: the company keeps chasing a customer for money it already credited, and the
  // balance is over-stated by exactly the note's own amount with nothing reporting it. The oldest
  // notes are the ones a capped read kept, so it was always the NEWEST credits that stopped
  // allocating — the ones a company is most likely to be asked about.
  return listAllDocuments(companyId, {
    typeId: 'credit-note',
    orderBy: { field: 'createdAt', direction: 'asc' },
  });
}

/**
 * Resolves `creditNotes` down to the ones that actually correct `invoiceId` and count — pure,
 * DB-free, so every rule below is directly testable with plain fixtures:
 *  - a credit note pointing at a DIFFERENT invoice (or none at all) is simply not this invoice's —
 *    skipped, no warning (it belongs to someone else's settlement).
 *  - a DRAFT is a document the user has not finished — see credit-note.descriptor.ts's own lifecycle
 *    comment, carried over verbatim from the removed pre-refactor settlement module's identical rule: it
 *    settles nothing, silently (an unfinished draft is normal, not a data problem).
 *  - a credit note whose OWN `currency` field differs from the invoice's is still COUNTED, at the
 *    exact same `computeCreditedAmountMinor` result every OTHER credit note gets (this file's own
 *    header on `CreditsForDocument.warnings` explains why: that number is always, unavoidably, the
 *    invoice's own currency already) — the mismatch is still NAMED in `warnings`, informationally,
 *    never silently hidden, but it no longer excludes the credit.
 *  - otherwise (matching currency), identical, unchanged behavior.
 */
export function creditsForInvoiceFromNotes(
  creditNotes: readonly DocumentInstanceResult[],
  invoiceId: string,
  invoiceDescriptor: DocumentTypeDescriptor,
  invoiceData: Record<string, unknown>,
  invoiceRule: ComputeTotalsOptions = {},
): CreditsForDocument {
  const invoiceCurrency = typeof invoiceData.currency === 'string' ? invoiceData.currency : undefined;

  const credits: DocumentCreditResult[] = [];
  const warnings: ServerMessage[] = [];

  for (const note of creditNotes) {
    const noteData = (note.data ?? {}) as Record<string, unknown>;
    if (noteData.invoice !== invoiceId) continue;
    if (note.status !== 'sent') continue;

    const label = note.displayNumber ?? note.id;
    const noteCurrency = typeof noteData.currency === 'string' ? noteData.currency : undefined;
    if (!noteCurrency || !invoiceCurrency) {
      warnings.push(serverMessage('documents.messages.credits.currencyUnrecorded', { label }));
    } else if (noteCurrency !== invoiceCurrency) {
      warnings.push(
        serverMessage('documents.messages.credits.currencyMismatch', {
          label,
          noteCurrency,
          invoiceCurrency,
        }),
      );
    }

    const amountMinor = computeCreditedAmountMinor(invoiceDescriptor, invoiceData, noteData, invoiceRule);

    credits.push({
      id: note.id,
      displayNumber: note.displayNumber ?? null,
      amountMinor,
      // ALWAYS the invoice's own currency — see this file's own header: the amount is computed FROM
      // the invoice's own priced lines, never the note's, so labeling it with `noteCurrency` when the
      // two differ would misrepresent what the number actually means (frontend's
      // document-settlement.tsx formats this value using this field). Falls back to `noteCurrency`,
      // then `''`, only for the data-anomaly case of an invoice with no recorded currency at all —
      // never reachable for a properly-saved invoice (`currency` is a required field).
      currency: invoiceCurrency ?? noteCurrency ?? '',
    });
  }

  return { credits, warnings };
}

/**
 * Which credit notes already credit one of `lineIds` on this invoice (issue #1276). A correction takes
 * a whole line (`correctedLines` carries no quantity), so a second one on the same line can only
 * credit more than was billed. Every ISSUED note counts, not only "sent" ones: one still "sending" or
 * "send_failed" already holds a number and will reach "sent". A draft reserves nothing. `noteId` is
 * the note being saved or sent, which never conflicts with itself.
 */
export function creditNotesAlreadyCrediting(
  creditNotes: readonly DocumentInstanceResult[],
  invoiceId: string,
  lineIds: readonly unknown[],
  noteId: string | undefined,
): DocumentInstanceResult[] {
  return creditNotes.filter((note) => {
    if (note.id === noteId || note.status === 'draft') return false;
    const noteData = (note.data ?? {}) as Record<string, unknown>;
    if (noteData.invoice !== invoiceId || !Array.isArray(noteData.correctedLines)) return false;
    return noteData.correctedLines.some((lineId) => lineIds.includes(lineId));
  });
}

/** What the ISSUED credit notes of one invoice take off it, gross minor units. Issued is anything but
 *  a draft, as in `creditNotesAlreadyCrediting`: a note "sending" or "send_failed" holds its number. */
export function issuedCreditedMinor(
  creditNotes: readonly DocumentInstanceResult[],
  invoiceId: string,
  invoiceDescriptor: DocumentTypeDescriptor,
  invoiceData: Record<string, unknown>,
  invoiceRule: ComputeTotalsOptions = {},
): number {
  return creditNotes.reduce((sum, note) => {
    const noteData = (note.data ?? {}) as Record<string, unknown>;
    if (note.status === 'draft' || noteData.invoice !== invoiceId) return sum;
    return sum + computeCreditedAmountMinor(invoiceDescriptor, invoiceData, noteData, invoiceRule);
  }, 0);
}

/**
 * The one entry point `documents.service.ts`'s `getSettlement` and `invoice-actions.ts`'s
 * "record-payment" both call — see this file's header for why "invoice" is, today, hardcoded as the
 * only correctable type: every OTHER document type simply has no credits, ever, the same way
 * `sumPaidMinorByDocument`'s own map (settlement/payments.ts) treats "not present" as "nothing
 * recorded" rather than every caller having to special-case each type by hand.
 */
export async function resolveCreditsForDocument(
  companyId: string,
  typeId: string,
  documentId: string,
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
  invoiceRule: ComputeTotalsOptions = {},
): Promise<CreditsForDocument> {
  if (typeId !== 'invoice') return { credits: [], warnings: [] };
  const creditNotes = await listCreditNotes(companyId);
  return creditsForInvoiceFromNotes(creditNotes, documentId, descriptor, data, invoiceRule);
}

/** `DocumentCreditResult[]` -> what `computeSettlement` actually needs — the exact same shape a
 *  `DocumentPayment[]` already gets narrowed to inline at every one of its own call sites, pulled
 *  out here since `credits` has two independent callers (documents.service.ts, invoice-actions.ts)
 *  that would otherwise each write this `.map` by hand. */
export function toSettlementCreditInputs(credits: readonly DocumentCreditResult[]): SettlementCreditInput[] {
  return credits.map((credit) => ({ id: credit.id, amountMinor: credit.amountMinor }));
}

/**
 * Every "credit-note" instance for the company — exported so a caller that needs credits for MANY
 * documents at once (contributions/invoice-contributions.ts's "pending invoices" dashboard widget)
 * can fetch ONCE and resolve each invoice's own credits against the same in-memory list, the same
 * "one query, many callers" shape `sumPaidMinorByDocument` already gives payments. `resolveCreditsForDocument`
 * above stays the one-document convenience built on top of this, for callers (documents.service.ts,
 * invoice-actions.ts) that only ever need a single document's credits.
 */
export { listCreditNotes };
