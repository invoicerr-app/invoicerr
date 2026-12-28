import { BadRequestException } from '@nestjs/common';

import { formatMinorFixed } from '@/utils/financial';

import { DocumentInstanceResult } from '../actions/action-registry';
import { DATE_PARAM_PATTERN, dateValueInRange, dayMs, isValidIsoDay } from '../date-params';
import { buildCreditNoteDescriptor } from '../descriptors/credit-note.descriptor';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { findOwnedDocumentsByIds, listAllDocuments } from '../persistence';
import { listCreditNotes } from '../settlement/credits';
import { listPaymentsInRange } from '../settlement/payments';
import { resolveInvoiceBalances } from '../settlement/unsettled-invoices';
import { computeDocumentTotals, DocumentTotals, totalsRuleOf } from '../totals/compute-totals';
import { linkedCreditNotePricingData } from '../totals/linked-credit-note';
import { AccountingLedgerRow, buildAccountingCsv } from './build-accounting-csv';
import { resolveClientLabels } from './client-labels';

/**
 * The GENERIC accounting CSV export (the CSV slice ONLY: a country-specific
 * ledger FORMAT — FR's FEC, DE's DATEV, the "L" part — needs a chart-of-accounts mapping
 * not built here; a future extension registers a formatter over the exact same rows this
 * file already resolves, never a rewrite of the resolution below).
 *
 * Same "gather + compute, never recompute a balance" discipline `settlement/client-statement.ts`
 * already established (this file's own header is the model this one copies): every amount comes from
 * `computeDocumentTotals`/`computeSettlement`, reused verbatim — this file only decides WHICH
 * documents/payments belong to the requested period and how to shape them into one
 * `AccountingLedgerRow` per real, issued fact. A self-contained function, not a class: nothing here
 * needs an injected provider (no DI at all — `accounting-export.module.ts` wires the controller alone),
 * the same "plain function module over the `prisma` singleton" shape `client-statement.ts` itself is.
 *
 * A `type`/`status` note on WHY the settlement's own `settled` boolean ends up on the "status" column
 * rather than a numeric "paid"/"outstanding" pair: this ledger's own "paid" NUMERIC column is reserved
 * for an actual cash event — a `DocumentPayment` row, one ledger line per payment, referencing the
 * invoice it settles by `reference` (see the "payment" row-building loop below). An accountant
 * reconciling this export computes an invoice's outstanding balance the same way a real ledger always
 * has: gross minus every payment row matching the same reference — never a second, pre-summed "amount
 * paid so far" column that could drift from the rows that actually justify it. `computeSettlement` is
 * still called for every invoice (never skipped) precisely so its own `settled` boolean — payments AND
 * credits already netted in, per that file's own header — is what the "status" column reports, rather
 * than this file re-deriving "is this paid off" by hand.
 */

/** The invoice's own base descriptor — see `client-statement.ts`'s identical constant for why a direct
 *  import is fine here: this file only ever computes totals for "invoice" instances. */
const INVOICE_DESCRIPTOR = buildInvoiceDescriptor();
const CREDIT_NOTE_DESCRIPTOR = buildCreditNoteDescriptor();

/** Every status an issued, numbered invoice can be in, whatever happened to its delivery. */
const EXPORTED_INVOICE_STATUSES = ['validated', 'sending', 'sent', 'send_failed'];

/** The same for a credit note: settlement counts "sent" only, the ledger lists every issued one. */
const EXPORTED_CREDIT_NOTE_STATUSES = ['sending', 'sent', 'send_failed'];

/** Parses+validates one `from`/`to` query param — a 400 naming which one and why, never a silent
 *  fallback (this module's own "never guess" discipline, same posture `resolveAgingBucket` holds for
 *  a document's own malformed date, just surfaced as a client error here instead of a silent
 *  degrade — the CALLER chose this date, so a mistake is worth telling them about). */
function parseDateParam(name: string, value: string | undefined): string {
  if (!value || !DATE_PARAM_PATTERN.test(value)) {
    throw new BadRequestException(`"${name}" must be a date in YYYY-MM-DD format.`);
  }
  if (!isValidIsoDay(value)) {
    throw new BadRequestException(`"${name}" is not a valid calendar date.`);
  }
  return value;
}

/** The first 10 characters of an ISO date(-time) string, or `''` for anything else — every date this
 *  export ever renders (an `issueDate` JSON field, or a `paidAt` Date column's own `toISOString()`)
 *  is normalized through this one function, so the CSV's own `date` column is always plain
 *  `YYYY-MM-DD`, never a full timestamp. */
function isoDatePart(value: unknown): string {
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return '';
}

function creditNoteRow(
  note: DocumentInstanceResult,
  client: string,
  currency: string,
  totals: Pick<DocumentTotals, 'netMinor' | 'vatMinor' | 'grossMinor'>,
): AccountingLedgerRow {
  const data = (note.data ?? {}) as Record<string, unknown>;
  return {
    type: 'credit-note',
    reference: note.displayNumber ?? note.id,
    date: isoDatePart(data.issueDate),
    client,
    currency,
    // Negative, so that summing a column over the ledger gives the revenue and VAT of the period.
    net: formatMinorFixed(-totals.netMinor, currency),
    vat: formatMinorFixed(-totals.vatMinor, currency),
    gross: formatMinorFixed(-totals.grossMinor, currency),
    paid: '',
    method: '',
    // Always "settled": a credit note carries no independent balance of its own.
    status: 'settled',
  };
}

/**
 * Priced from the corrected invoice's lines when the note points at some, from its own lines
 * otherwise (a free or imported note). The invoice is loaded by id, so an imported one is found
 * even when imported invoices are not listed.
 */
async function creditNoteRows(
  companyId: string,
  notes: readonly DocumentInstanceResult[],
): Promise<AccountingLedgerRow[]> {
  const linkedIds = notes
    .map((note) => (note.data as Record<string, unknown>).invoice)
    .filter((id): id is string => typeof id === 'string' && id !== '');
  const invoices = await findOwnedDocumentsByIds(companyId, linkedIds);
  const invoicesById = new Map(invoices.map((invoice) => [invoice.id, invoice]));

  return notes.flatMap((note) => {
    const data = note.data as Record<string, unknown>;
    const invoice = invoicesById.get(data.invoice as string);
    // A note issued here follows its invoice out of the ledger: cancelled, or gone.
    const unlisted = data.invoice && (!invoice || invoice.status === 'cancelled');
    if (unlisted && note.status !== 'imported') return [];
    const invoiceData = (invoice?.data ?? {}) as Record<string, unknown>;
    const fromInvoice = invoice && Array.isArray(data.correctedLines) && data.correctedLines.length > 0;
    const totals = fromInvoice
      ? computeDocumentTotals(
          INVOICE_DESCRIPTOR,
          linkedCreditNotePricingData(data, invoiceData),
          totalsRuleOf(invoice),
        )
      : computeDocumentTotals(CREDIT_NOTE_DESCRIPTOR, data, totalsRuleOf(note));
    const client = invoiceData.client ?? data.client;
    return [creditNoteRow(note, typeof client === 'string' ? client : '', totals.currency ?? '', totals)];
  });
}

/**
 * The full ledger for `[fromParam, toParam]` (both inclusive, `YYYY-MM-DD`), as a ready-to-download
 * CSV string. See this file's own header for the row-shaping rules; see `build-accounting-csv.ts` for
 * the (pure) CSV syntax itself.
 */
export async function buildAccountingExport(
  companyId: string,
  fromParam: string,
  toParam: string,
  includeImported = false,
): Promise<string> {
  const from = parseDateParam('from', fromParam);
  const to = parseDateParam('to', toParam);
  const fromMs = dayMs(from);
  const toMs = dayMs(to);
  if (fromMs > toMs) {
    throw new BadRequestException('"from" must not be after "to".');
  }

  // Imported documents are opt-in: the previous tool's own export already has them.
  const invoiceStatuses = includeImported
    ? [...EXPORTED_INVOICE_STATUSES, 'imported']
    : EXPORTED_INVOICE_STATUSES;

  // Paged until exhausted: a capped read would silently drop older invoices from the period.
  const issuedInvoices = await listAllDocuments(companyId, {
    typeId: 'invoice',
    status: invoiceStatuses,
  });
  const creditNotes = await listCreditNotes(companyId);
  const balances = await resolveInvoiceBalances(companyId, INVOICE_DESCRIPTOR, issuedInvoices, creditNotes);

  const rows: AccountingLedgerRow[] = [];

  // === Invoice rows: the INVOICE's own issueDate must fall in the period. ===
  for (const { invoice, totals, settlement } of balances) {
    const data = (invoice.data ?? {}) as Record<string, unknown>;
    if (!dateValueInRange(data.issueDate, fromMs, toMs)) continue;
    const currency = typeof data.currency === 'string' ? data.currency : '';
    rows.push({
      type: 'invoice',
      reference: invoice.displayNumber ?? invoice.id,
      date: isoDatePart(data.issueDate),
      // The raw id, resolved to a real label below, once every id is known.
      client: typeof data.client === 'string' ? data.client : '',
      currency,
      net: formatMinorFixed(totals.netMinor, currency),
      vat: formatMinorFixed(totals.vatMinor, currency),
      gross: formatMinorFixed(totals.grossMinor, currency),
      paid: '',
      method: '',
      status: settlement.settled ? 'settled' : 'outstanding',
    });
  }

  // === Credit-note rows: the CREDIT NOTE's own issueDate must fall in the period, whatever its
  //     invoice's date. ===
  const creditNoteStatuses = includeImported
    ? [...EXPORTED_CREDIT_NOTE_STATUSES, 'imported']
    : EXPORTED_CREDIT_NOTE_STATUSES;
  const exportedNotes = creditNotes.filter(
    (note) =>
      creditNoteStatuses.includes(note.status) &&
      dateValueInRange((note.data as Record<string, unknown>).issueDate, fromMs, toMs),
  );
  rows.push(...(await creditNoteRows(companyId, exportedNotes)));

  // === Payment rows: `paidAt` is a real column — filtered in SQL (`listPaymentsInRange`), never in
  //     memory. Resolved through an UNCAPPED, exact-id lookup (`findOwnedDocumentsByIds`), never the
  //     `issuedInvoices` list above: a payment's own `documentId` can, in principle, reference
  //     a document that was never issued, which that list deliberately excludes. ===
  const fromDate = new Date(`${from}T00:00:00.000Z`);
  const toDate = new Date(`${to}T23:59:59.999Z`);
  const payments = await listPaymentsInRange(companyId, fromDate, toDate);

  const paymentDocuments = await findOwnedDocumentsByIds(
    companyId,
    payments.map((payment) => payment.documentId),
  );
  const paymentDocumentsById = new Map(paymentDocuments.map((document) => [document.id, document]));

  for (const payment of payments) {
    const document = paymentDocumentsById.get(payment.documentId);
    const documentData = (document?.data ?? {}) as Record<string, unknown>;
    const documentClientId = typeof documentData.client === 'string' ? documentData.client : null;
    // `documentAmountMinor`, and the DOCUMENT's own currency — NEVER the raw `amountMinor`/
    // `payment.currency` (see `settlement/payments.ts`'s own `toSettlementPaymentInputs` header): this
    // is the EXACT figure `computeSettlement` already counted as "paid" for that document, so a
    // payment row and the invoice row it settles can always be reconciled by their shared `reference`.
    const documentCurrency =
      typeof documentData.currency === 'string' ? documentData.currency : payment.currency;
    rows.push({
      type: 'payment',
      reference: document?.displayNumber ?? document?.id ?? payment.documentId,
      date: isoDatePart(payment.paidAt),
      client: documentClientId ?? '',
      currency: documentCurrency,
      net: '',
      vat: '',
      gross: '',
      paid: formatMinorFixed(payment.documentAmountMinor, documentCurrency),
      method: payment.method ?? '',
      // Blank, not "paid" — a payment is (per `compute-settlement.ts`'s own header) "a single complete
      // act", never a state that can itself be "settled" or "outstanding".
      status: '',
    });
  }

  // === Resolve every client id collected above to a real label, in ONE batched query — rows were
  //     built with the raw id in `client` as a placeholder specifically so this happens exactly once,
  //     after every row (invoice, credit-note, AND payment) has contributed its own id. ===
  const clientIds = rows.map((row) => row.client).filter((id): id is string => id !== '');
  const clientLabels = await resolveClientLabels(companyId, clientIds);
  for (const row of rows) {
    if (row.client) row.client = clientLabels.get(row.client) ?? row.client;
  }

  // Chronological order — an accountant reading this ledger scans it as a timeline, not grouped by
  // kind; ties (same date) keep the order they were pushed in above (invoices, then credit notes,
  // then payments) since `Array#sort` in this runtime is stable.
  rows.sort((a, b) => a.date.localeCompare(b.date));

  return buildAccountingCsv(rows);
}
