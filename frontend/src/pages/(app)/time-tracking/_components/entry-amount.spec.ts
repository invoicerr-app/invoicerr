import { describe, expect, it } from "vitest"

import type { TimeEntry } from "@/types"

import { entryAmount } from "./entry-amount"

const entry = (durationMinutes: number, effectiveHourlyRate: number) =>
  ({ durationMinutes, effectiveHourlyRate }) as TimeEntry

const total = (entries: TimeEntry[]) => entries.reduce((sum, item) => sum + entryAmount(item, "EUR"), 0)

describe("entryAmount", () => {
  it("matches the generated invoice for short entries", () => {
    expect(total([entry(10, 90), entry(25, 90)])).toBeCloseTo(53.1, 2)
    expect(total([entry(50, 60), entry(20, 100), entry(7, 95)])).toBeCloseTo(94.2, 2)
  })
})
