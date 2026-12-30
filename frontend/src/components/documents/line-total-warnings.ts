import type { ServerMessage } from "@/lib/server-message"

/**
 * `data.lineTotalWarnings`: a RESERVED key (never a declared `DocumentFieldDescriptor`), the same
 * convention `received-invoice.descriptor.ts`'s own `fileRef`/`fileName`/`fileMime` already use for
 * bookkeeping the generic field-render never touches. Read here GENERICALLY, by key name only:
 * nothing below names "received-invoice" (the backend's own `received-invoices/
 * line-totals-check.ts` is the only writer today; any future type could reuse the same key
 * and get this same rendering for free, exactly the "a country/type is data" discipline the rest of
 * this module already holds).
 *
 * BOTH stored shapes are accepted: records written before the message-key switch carry plain
 * `string[]` (the only writer, `actions/received-invoice-actions.ts`, never rewrites the
 * JSONB on read), so an old received invoice keeps showing its warning instead of silently losing it.
 * Same "old column, new column" split `document-archive-section.tsx` already makes for
 * `retentionBasisMessage`/`retentionBasis`.
 */
export type LineTotalWarning = ServerMessage | string

export function extractLineTotalWarnings(data: Record<string, unknown> | undefined): LineTotalWarning[] {
  // `importWarnings` (a received deposit's values left out) and `documentTypeWarnings` (an unknown
  // type code) travel with them, told apart by their keys.
  const warnings = [data?.documentTypeWarnings, data?.importWarnings, data?.lineTotalWarnings].flatMap((w) =>
    Array.isArray(w) ? w : [],
  )
  return warnings.filter(
    (w): w is LineTotalWarning =>
      typeof w === "string" ||
      (typeof w === "object" && w !== null && typeof (w as ServerMessage).key === "string"),
  )
}
