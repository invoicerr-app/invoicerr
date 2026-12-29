import { isCurrencyInForce } from '../../../utils/currencies';
import { DocumentFieldDescriptor } from './types';

interface StoredDocument {
  number?: number | null;
  displayNumber?: string | null;
  data?: unknown;
}

function storedCurrency(document: StoredDocument): unknown {
  return (document.data as Record<string, unknown> | null | undefined)?.currency;
}

/** Imported documents carry a `displayNumber` and no `number`. */
function isIssued(document: StoredDocument): boolean {
  return document.number != null || Boolean(document.displayNumber);
}

export interface KeptCurrencyInput {
  fields: DocumentFieldDescriptor[];
  data: Record<string, unknown>;
  /** Whether this document type takes a number. One that does not only records what was received. */
  numbered: boolean;
  existing?: StoredDocument;
  findReferenced: (typeId: string, id: string) => Promise<StoredDocument | null>;
}

/**
 * The codes outside ISO 4217 in force that this write may still carry: the one an issued document (or a
 * received record) already holds, and the one inherited from an issued document it is locked to.
 */
export async function keptCurrencies(input: KeptCurrencyInput): Promise<string[]> {
  const { fields, data, numbered, existing, findReferenced } = input;
  const candidates: unknown[] = [];

  if (existing && (!numbered || isIssued(existing))) candidates.push(storedCurrency(existing));

  for (const field of fields) {
    const lock = field.isCurrency ? field.lockedFromReference : undefined;
    const id = lock ? data[lock.field] : undefined;
    if (!lock || typeof id !== 'string') continue;
    const referenced = await findReferenced(lock.entity, id);
    if (referenced && isIssued(referenced)) candidates.push(storedCurrency(referenced));
  }

  return candidates.filter((code): code is string => typeof code === 'string' && !isCurrencyInForce(code));
}

/** Accepts `codes` on every currency field, without ever offering them. Returns new field objects. */
export function acceptCurrencies(
  fields: DocumentFieldDescriptor[],
  codes: readonly string[],
): DocumentFieldDescriptor[] {
  if (codes.length === 0) return fields;
  const legacyOptions = codes.map((code) => ({ value: code, label: code }));
  return fields.map((field) => (field.isCurrency ? { ...field, legacyOptions } : field));
}
