import { describe, expect, it } from "vitest"

import { formatMajor, formatMinor } from "./money"

describe("formatMajor", () => {
  it("prints the currency's own decimals, then the currency", () => {
    expect(formatMajor(12, "EUR")).toBe("12.00 EUR")
    expect(formatMajor(1234.5, "JPY")).toBe("1235 JPY")
    expect(formatMajor(1.5, "KWD")).toBe("1.500 KWD")
  })

  it("is what formatMinor prints once the amount is in major units", () => {
    expect(formatMinor(1200, "EUR")).toBe(formatMajor(12, "EUR"))
  })
})
