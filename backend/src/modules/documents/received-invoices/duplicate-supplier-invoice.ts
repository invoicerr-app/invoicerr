/**
 * The same supplier invoice deposited again in another file (UBL, then CII, then Factur-X): the
 * upload's SHA-256 check cannot see it, and paying it twice is the risk. Matched on the supplier's
 * own invoice number and the supplier.
 */
import { ConflictException } from '@nestjs/common';

import { listAllDocuments } from '../persistence';
import { isCreditNote } from './document-kind';

export async function assertNoSupplierInvoiceTwin(
  companyId: string,
  documentId: string | undefined,
  data: Record<string, unknown>,
  /** Only a twin in one of these statuses blocks; a rejected record never should. */
  statuses: string[],
): Promise<void> {
  const supplierNumber = text(data.supplierNumber);
  if (!supplierNumber) return;

  const candidates = await listAllDocuments(companyId, {
    typeId: 'received-invoice',
    status: statuses,
    dataEquals: { supplierNumber },
  });
  const twin = candidates.find((candidate) => {
    const other = (candidate.data ?? {}) as Record<string, unknown>;
    return (
      candidate.id !== documentId &&
      // A supplier may give a credit note the number of the invoice it corrects.
      isCreditNote(data) === isCreditNote(other) &&
      sameSupplier(data, other) &&
      sameIssueYear(data, other)
    );
  });
  if (!twin) return;

  throw new ConflictException(
    `Supplier invoice "${supplierNumber}" from this supplier is already on record ` +
      `(document "${twin.id}", ${twin.status}). Reject or delete one of the two records.`,
  );
}

/** By linked record when both have one, by printed name otherwise. An unknown supplier matches nothing. */
function sameSupplier(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const [idA, idB] = [text(a.supplierClient), text(b.supplierClient)];
  if (idA && idB) return idA === idB;
  const name = (value: unknown) => text(value)?.replace(/\s+/g, ' ').toLowerCase();
  const nameA = name(a.supplier);
  return !!nameA && nameA === name(b.supplier);
}

/** Some suppliers restart their numbering every year. */
function sameIssueYear(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const [yearA, yearB] = [text(a.issueDate)?.slice(0, 4), text(b.issueDate)?.slice(0, 4)];
  return !yearA || !yearB || yearA === yearB;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
