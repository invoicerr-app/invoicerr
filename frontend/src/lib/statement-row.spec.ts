import { describe, expect, it } from "vitest"

import type { ClientStatementDocumentRow } from "@/types"

import { formatDate } from "./format"
import { statementAmountMinor, statementDate } from "./statement-row"

function row(typeId: "invoice" | "credit-note"): ClientStatementDocumentRow {
  return { typeId, amountMinor: 12000 } as ClientStatementDocumentRow
}

describe("statement rows", () => {
  it("reads a credit note as a deduction and leaves an invoice as is", () => {
    expect(statementAmountMinor(row("credit-note"))).toBe(-12000)
    expect(statementAmountMinor(row("invoice"))).toBe(12000)
  })

  it("formats a stored day as that same calendar day, and a missing one as a dash", () => {
    expect(statementDate("2026-08-31")).toBe(formatDate(new Date(2026, 7, 31)))
    expect(statementDate(null)).toBe("-")
  })
})
