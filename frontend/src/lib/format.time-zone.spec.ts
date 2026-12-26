import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { formatMandateDate } from "@/components/channel-banner"
import { formatCalendarDate, formatDate, formatShortDate } from "./format"

// Issue #1380: west of UTC, a stored day was shown as the day before.
describe.each(["America/Los_Angeles", "America/New_York", "Europe/Paris"])("calendar dates in %s", (zone) => {
  beforeEach(() => {
    vi.stubEnv("TZ", zone)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("shows a bare date as the day it names", () => {
    expect(formatDate("2026-08-30", "en-US")).toBe("8/30/2026")
    expect(formatShortDate("2026-08-30", "en-US")).toBe("Aug 30, 2026")
    expect(formatCalendarDate("2026-08-30", "en-US")).toBe("8/30/2026")
    expect(formatMandateDate("en-US", "2026-09-01")).toBe("September 1, 2026")
  })

  it("shows a day stored as UTC midnight as that day", () => {
    expect(formatCalendarDate("2026-08-30T00:00:00.000Z", "en-US")).toBe("8/30/2026")
    expect(formatCalendarDate(new Date("2026-08-30T00:00:00.000Z"), "en-US")).toBe("8/30/2026")
  })
})
