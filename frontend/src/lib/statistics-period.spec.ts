import { describe, expect, it } from "vitest"

import { isInPeriod, periodMonthRange } from "./statistics-period"

const NOW = new Date("2026-12-22T12:00:00Z")

describe("statistics period filter", () => {
  it("counts the current month as one of the months of the period", () => {
    expect(periodMonthRange("thisMonth", NOW)).toEqual({ from: "2026-12", to: "2026-12" })
    expect(periodMonthRange("last3Months", NOW)).toEqual({ from: "2026-10", to: "2026-12" })
    expect(periodMonthRange("last12Months", NOW)).toEqual({ from: "2026-01", to: "2026-12" })
    expect(periodMonthRange("allTime", NOW)).toBeNull()
  })

  it("crosses the year boundary", () => {
    expect(periodMonthRange("last3Months", new Date("2026-01-31T12:00:00Z"))).toEqual({
      from: "2025-11",
      to: "2026-01",
    })
  })

  it("leaves out future months and keeps the whole current one", () => {
    expect(isInPeriod("2027-01-01", "thisMonth", NOW)).toBe(false)
    expect(isInPeriod("2026-12-31T23:00:00.000Z", "thisMonth", NOW)).toBe(true)
    expect(isInPeriod("2026-11-30", "thisMonth", NOW)).toBe(false)
    expect(isInPeriod("2027-01-01", "allTime", NOW)).toBe(true)
  })
})
