import type { ClientStatementDocumentRow } from "@/types"

import { fromCalendarDate } from "./calendar-date"
import { formatDate } from "./format"

/** The API states a credit note's amount as a positive figure (it reduces an invoice's claim, it is
 *  not a claim of its own). On a statement it has to read as a deduction, so the screens flip it. */
export function statementAmountMinor(row: ClientStatementDocumentRow): number {
  return row.typeId === "credit-note" ? -row.amountMinor : row.amountMinor
}

/** Read as a calendar day, so a date never shifts by one west of Greenwich. */
export function statementDate(value: string | null): string {
  const date = fromCalendarDate(value)
  return date ? formatDate(date) : "-"
}
