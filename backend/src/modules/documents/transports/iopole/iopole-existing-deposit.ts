import prisma from '@/prisma/prisma.service';

import { IopoleSearchEntry } from './iopole-client';

/** States after which depositing the same number again is safe: the platform refused the file. */
const REFUSED_STATES = new Set(['INVALID', 'CONVERSION_FAILED']);

/** States that prove the platform holds the invoice. Anything else is left to a human. */
const HELD_STATES = new Set([
  'PENDING',
  'VALID',
  'PROCESSING',
  'CONVERTED',
  'DELIVERY_PENDING',
  'DELIVERED',
  'NOT_DELIVERED',
  'NOT_TRANSMITTED',
]);

export type ExistingDeposit =
  { outcome: 'none' } | { outcome: 'found'; invoiceId: string } | { outcome: 'to-verify'; reason: string };

/** Among the entries showing no number yet, the ids another document of this company was sent as. */
export async function idsHeldByOtherDocuments(
  entries: IopoleSearchEntry[],
  companyId: string,
  documentId: string,
): Promise<Set<string>> {
  const unnumbered = entries.flatMap((entry) =>
    !entry.businessData?.invoiceId && entry.metadata?.invoiceId ? [entry.metadata.invoiceId] : [],
  );
  if (unnumbered.length === 0) return new Set();
  const documents = await prisma.documentInstance.findMany({
    where: { companyId, id: { not: documentId }, transportRef: { in: unnumbered } },
    select: { transportRef: true },
  });
  return new Set(documents.flatMap((document) => document.transportRef ?? []));
}

/**
 * Decides, from the platform's outbound invoices, whether `number` is already deposited.
 * `correctedNumber` is set for a credit note: it may share its number with an invoice, so a match
 * counts only when it references the invoice this credit note corrects.
 */
export function findExistingDeposit(
  entries: IopoleSearchEntry[],
  number: string,
  correctedNumber?: string,
  accountedFor: ReadonlySet<string> = new Set(),
): ExistingDeposit {
  const live = entries.filter((entry) => !REFUSED_STATES.has(entry.metadata?.state ?? ''));
  const matches = live.filter((entry) => entry.businessData?.invoiceId?.trim() === number);

  if (matches.length === 0) {
    const unknown = live.some(
      (entry) => !entry.businessData?.invoiceId && !accountedFor.has(entry.metadata?.invoiceId ?? ''),
    );
    return unknown
      ? { outcome: 'to-verify', reason: 'Iopole holds an invoice whose number it does not show yet' }
      : { outcome: 'none' };
  }

  // A DUPLICATED entry is the rejected copy of another one, so it never competes with the original.
  const originals = matches.filter((entry) => entry.metadata?.state !== 'DUPLICATED');
  const [match] = originals;
  const invoiceId = match?.metadata?.invoiceId;
  const referencesMatch =
    !correctedNumber ||
    match?.businessData?.referencedDocuments?.some((ref) => ref.invoiceId === correctedNumber);

  const held = HELD_STATES.has(match?.metadata?.state ?? '');
  if (originals.length === 1 && invoiceId && held && referencesMatch) {
    return { outcome: 'found', invoiceId };
  }
  const found = matches.map((entry) => `${entry.metadata?.invoiceId} (${entry.metadata?.state})`);
  return { outcome: 'to-verify', reason: `Iopole already lists number ${number}: ${found.join(', ')}` };
}
