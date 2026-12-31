import { describe, expect, it } from "vitest"

import { countPassedOccurrences } from "./recurrence-backlog"

const NOW = new Date("2026-05-10T15:00:00.000Z")

describe("countPassedOccurrences", () => {
  it.each([
    ["2026-01-31", "monthly", 4], // 31 Jan, 28 Feb, 31 Mar, 30 Apr
    ["2026-03-10", "monthly", 3], // today's own occurrence counts
    ["2026-04-26", "weekly", 3],
    ["2025-12-01", "quarterly", 2],
    ["2025-05-11", "yearly", 1],
    ["2026-05-10", "monthly", 0], // starting today is not catching up
    ["2026-06-01", "monthly", 0],
  ])("%s, %s: %i", (first, cadence, expected) => {
    expect(countPassedOccurrences(first, cadence, NOW)).toBe(expected)
  })

  it("is 0 while the form has no date yet", () => {
    expect(countPassedOccurrences("", "monthly", NOW)).toBe(0)
    expect(countPassedOccurrences(undefined, "monthly", NOW)).toBe(0)
  })
})
