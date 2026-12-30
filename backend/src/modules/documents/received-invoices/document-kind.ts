/** What a received document is, from its UNTDID 1001 type code (BT-3). International codes only. */
export type ReceivedDocumentKind = 'invoice' | 'credit-note';

const INVOICE_CODES = new Set(['380', '384', '386', '389', '393', '471', '472', '473', '500', '501']);
const CREDIT_NOTE_CODES = new Set(['261', '262', '381', '396', '502', '503']);

export const CREDIT_NOTE_KIND: ReceivedDocumentKind = 'credit-note';

/**
 * `ublRoot` is the root element name of a UBL file. A `CreditNote` root or a credit note code wins
 * over everything else. An unknown code gives `undefined`, even under an `Invoice` root: it is named
 * to the user, never read as an invoice.
 */
export function documentKindOf(
  typeCode: string | undefined,
  ublRoot?: string,
): ReceivedDocumentKind | undefined {
  if (ublRoot === 'CreditNote' || (typeCode && CREDIT_NOTE_CODES.has(typeCode))) return CREDIT_NOTE_KIND;
  if (typeCode) return INVOICE_CODES.has(typeCode) ? 'invoice' : undefined;
  return ublRoot === 'Invoice' ? 'invoice' : undefined;
}

export function isCreditNote(data: Record<string, unknown>): boolean {
  return data.documentKind === CREDIT_NOTE_KIND;
}
