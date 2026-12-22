import { describe, expect, it } from "vitest"

import { parseStatementAmount } from "./statement-amount"

describe("parseStatementAmount", () => {
  it.each(["(45,90)", "\u221245,90", "45,90 DR", "45,90-", "-45,90 \u20ac", "EUR -45,90"])(
    "keeps the debit %s negative",
    (raw) => {
      expect(parseStatementAmount(raw, ",", "EUR")).toBe(-45.9)
    },
  )

  it.each(["-45,90", "DR 45,90", "45,90DR", "-45,90 DR"])("reads %s as a debit", (raw) => {
    expect(parseStatementAmount(raw, ",", "EUR")).toBe(-45.9)
  })

  it.each(["45,90 CR", "CR45,90", "+45,90", "45,90+"])("reads %s as a credit", (raw) => {
    expect(parseStatementAmount(raw, ",", "EUR")).toBe(45.9)
  })

  it("reads credits and grouped thousands", () => {
    expect(parseStatementAmount("1 234,56 \u20ac", ",", "EUR")).toBe(1234.56)
    expect(parseStatementAmount("1'234.50 CR", ".", "CHF")).toBe(1234.5)
  })

  it.each(["45,90 S", "-45,90 CR", "abc", ""])("refuses %s", (raw) => {
    expect(parseStatementAmount(raw, ",", "EUR")).toBeNull()
  })

  // The trailing dash means "no cents" here, so it must never come out as a debit. "45,90-" above
  // stays one.
  it.each([
    "45.-",
    "45.\u2013",
    "45,-",
    "1.234,-",
    "kr 45,-",
  ])("refuses %s rather than reading a debit", (raw) => {
    expect(parseStatementAmount(raw, ",", "EUR")).toBeNull()
  })
})
