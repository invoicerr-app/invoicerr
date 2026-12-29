import { ConflictException } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';

import { ledgerClock, lockPaymentLedger, sealPendingPayments } from '../payment-ledger/seal';
import { SettlementPaymentInput } from './compute-settlement';

/**
 * Shared, tenant-safe persistence for `DocumentPayment` rows — the exact same discipline
 * persistence.ts already holds for `DocumentInstance`: every query scoped by `companyId`, so a
 * scripted client can never read or write another company's payments by guessing an id.
 *
 * A payment is never UPDATED or DELETED: recording one is a single, complete act (see
 * compute-settlement.ts's own header on why a payment isn't a document with a lifecycle), and the
 * database refuses both (`payment-ledger/`). A mis-entered payment is corrected by a reversing one
 * (`payment-ledger/reverse.ts`).
 */

export interface DocumentPaymentResult {
  id: string;
  documentId: string;
  /** The amount ACTUALLY received, in the payment's OWN currency (`currency` below) — see
   *  `DocumentPayment`'s own schema.prisma comment. Audit trail, never fed to `computeSettlement`
   *  directly — see `documentAmountMinor`. */
  amountMinor: number;
  currency: string;
  /** The settlement-relevant figure, ALWAYS already in the document's own currency — see
   *  `DocumentPayment`'s own schema.prisma comment and `toSettlementPaymentInputs` below. */
  documentAmountMinor: number;
  /** Null exactly when `documentAmountMinor === amountMinor` (no conversion was applied). */
  conversionRate: number | null;
  conversionRateAsOf: Date | null;
  conversionSource: string | null;
  method: string | null;
  paidAt: Date;
  note: string | null;
  createdAt: Date;
  /** Position in the company's payment ledger; null only between insert and seal. */
  ledgerSequence: number | null;
  /** The payment this one reverses, for a reversing entry. */
  reversesPaymentId: string | null;
}

export interface RecordPaymentInput {
  companyId: string;
  documentId: string;
  amountMinor: number;
  currency: string;
  documentAmountMinor: number;
  conversionRate?: number | null;
  conversionRateAsOf?: Date | null;
  conversionSource?: string | null;
  method?: string;
  paidAt: Date;
  note?: string;
  /** Set only by `payment-ledger/reverse.ts`: the payment this negative one cancels. */
  reversesPaymentId?: string;
  /** Set for a request made by a person or an API key: an identical payment recorded moments ago is a
   *  replay of that request (a double-clicked "Confirm"), and is refused. Left unset for internal
   *  callers, where two identical payments can both be real (two equal bank statement lines). */
  refuseReplay?: boolean;
}

export const PAYMENT_REPLAY_WINDOW_MS = 10_000;
export const PAYMENT_ALREADY_RECORDED_CODE = 'PAYMENT_ALREADY_RECORDED';

/** Prisma's `Decimal | null` -> plain `number | null` — the one boundary this file crosses that type
 *  at, same convention as currency-rates.store.ts's own `toResult`. */
export function toPaymentResult(row: {
  id: string;
  documentId: string;
  amountMinor: number;
  currency: string;
  documentAmountMinor: number;
  conversionRate: { toString(): string } | null;
  conversionRateAsOf: Date | null;
  conversionSource: string | null;
  method: string | null;
  paidAt: Date;
  note: string | null;
  createdAt: Date;
  ledgerSequence: number | null;
  reversesPaymentId: string | null;
}): DocumentPaymentResult {
  return {
    id: row.id,
    documentId: row.documentId,
    amountMinor: row.amountMinor,
    currency: row.currency,
    documentAmountMinor: row.documentAmountMinor,
    conversionRate: row.conversionRate ? Number(row.conversionRate.toString()) : null,
    conversionRateAsOf: row.conversionRateAsOf,
    conversionSource: row.conversionSource,
    method: row.method,
    paidAt: row.paidAt,
    note: row.note,
    createdAt: row.createdAt,
    ledgerSequence: row.ledgerSequence,
    reversesPaymentId: row.reversesPaymentId,
  };
}

export async function recordPayment(input: RecordPaymentInput): Promise<DocumentPaymentResult> {
  const row = await prisma.$transaction(async (tx) => {
    await lockPaymentLedger(tx, input.companyId);
    const now = await ledgerClock(tx);
    // Read under the ledger lock, so of two concurrent requests the second one sees the first's row,
    // on whichever replica each of them landed.
    if (input.refuseReplay) {
      const replayed = await tx.documentPayment.findFirst({
        where: {
          companyId: input.companyId,
          documentId: input.documentId,
          amountMinor: input.amountMinor,
          currency: input.currency,
          paidAt: input.paidAt,
          method: input.method ?? null,
          note: input.note ?? null,
          // A cancelled payment no longer counts, so typing it again is not a replay.
          reversedBy: null,
          createdAt: { gte: new Date(now.getTime() - PAYMENT_REPLAY_WINDOW_MS) },
        },
        select: { id: true },
      });
      if (replayed) {
        throw new ConflictException({
          message: 'This payment has just been recorded. It was not recorded a second time.',
          code: PAYMENT_ALREADY_RECORDED_CODE,
        });
      }
    }
    const created = await tx.documentPayment.create({
      data: {
        companyId: input.companyId,
        documentId: input.documentId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        documentAmountMinor: input.documentAmountMinor,
        conversionRate: input.conversionRate ?? null,
        conversionRateAsOf: input.conversionRateAsOf ?? null,
        conversionSource: input.conversionSource ?? null,
        method: input.method ?? null,
        paidAt: input.paidAt,
        note: input.note ?? null,
        reversesPaymentId: input.reversesPaymentId ?? null,
        createdAt: now,
      },
    });
    await sealPendingPayments(tx, input.companyId);
    // A reversed payment no longer settles anything: the bank line it came from can be matched again.
    if (input.reversesPaymentId) {
      await tx.bankStatementLine.updateMany({
        where: { companyId: input.companyId, reconciledPaymentId: input.reversesPaymentId },
        data: {
          status: 'UNMATCHED',
          reconciledDocumentId: null,
          reconciledPaymentId: null,
          reconciledAt: null,
        },
      });
    }
    return tx.documentPayment.findUniqueOrThrow({ where: { id: created.id } });
  });
  return toPaymentResult(row);
}

/** Every payment recorded against one document, oldest first — the order a "Payments" list reads
 *  naturally (first payment at the top, most recent at the bottom). */
export async function listPayments(companyId: string, documentId: string): Promise<DocumentPaymentResult[]> {
  const rows = await prisma.documentPayment.findMany({
    where: { companyId, documentId },
    orderBy: { paidAt: 'asc' },
  });
  return rows.map(toPaymentResult);
}

/** `DocumentPaymentResult[]` -> what `computeSettlement` actually needs — mirrors
 *  `settlement/credits.ts`'s own `toSettlementCreditInputs`. Reads `documentAmountMinor`, NEVER the
 *  raw `amountMinor` (see `DocumentPaymentResult`'s own header on the two figures being different
 *  once a payment has been converted): the two coincide only when a payment
 *  already matched the document's own currency. */
export function toSettlementPaymentInputs(
  payments: readonly DocumentPaymentResult[],
): SettlementPaymentInput[] {
  return payments.map((payment) => ({ amountMinor: payment.documentAmountMinor }));
}

/**
 * Every payment recorded ACROSS THE WHOLE COMPANY whose `paidAt` falls within `[from, to]` (inclusive)
 * — the period-wide read accounting-export/accounting-export.service.ts's ledger needs.
 * `paidAt` is a real DateTime column, so this filters in SQL, never in
 * memory — unlike a document's own `issueDate` (buried in the JSON `data` field, filtered by callers
 * instead - see date-params.ts's own `dateValueInRange`). Not scoped to one document, unlike
 * `listPayments` above: this is the "one query, many documents" shape `sumPaidMinorByDocument` already
 * holds for a SUM, extended here to the payment ROWS themselves. Ordered by `paidAt`, oldest first —
 * a ledger reads chronologically, the same convention `listPayments` already holds.
 */
export async function listPaymentsInRange(
  companyId: string,
  from: Date,
  to: Date,
): Promise<DocumentPaymentResult[]> {
  const rows = await prisma.documentPayment.findMany({
    where: { companyId, paidAt: { gte: from, lte: to } },
    orderBy: { paidAt: 'asc' },
  });
  return rows.map(toPaymentResult);
}

/**
 * The total paid, in minor units OF THE DOCUMENT'S OWN CURRENCY, for each of `documentIds` — ONE
 * grouped query rather than one lookup per document, for the dashboard's "pending invoices"
 * contribution (contributions/invoice-contributions.ts), which reads this for every sent invoice of
 * the company at once. A document with no payments at all is simply ABSENT
 * from the returned map (never a zero entry) — the caller treats "not in the map" as "nothing paid
 * yet", the same "absence means zero" convention `computeSettlement` itself holds for an empty
 * `payments` array.
 *
 * Sums `documentAmountMinor`, NOT `amountMinor` — see `DocumentPaymentResult`'s
 * own header: a foreign-currency payment's `amountMinor` is in ITS OWN currency, which this grouped
 * sum (one total PER document, implicitly in that document's currency) would otherwise silently mix
 * with same-currency payments — exactly the "one number, several currencies pretending to be one"
 * bug the `documentAmountMinor` column exists to close.
 */
export async function sumPaidMinorByDocument(
  companyId: string,
  documentIds: string[],
): Promise<Map<string, number>> {
  if (documentIds.length === 0) return new Map();

  const grouped = await prisma.documentPayment.groupBy({
    by: ['documentId'],
    where: { companyId, documentId: { in: documentIds } },
    _sum: { documentAmountMinor: true },
  });

  const sums = new Map<string, number>();
  for (const row of grouped) {
    sums.set(row.documentId, row._sum.documentAmountMinor ?? 0);
  }
  return sums;
}
