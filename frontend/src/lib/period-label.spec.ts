import type { TFunction } from "i18next"
import { describe, expect, it, vi } from "vitest"

import { periodLabel } from "./period-label"

describe("periodLabel", () => {
  const t = vi.fn(() => "quarter label") as unknown as TFunction

  it("names a month in the given locale, capitalised", () => {
    expect(periodLabel("2026-12", "en", t)).toBe("December 2026")
    expect(periodLabel("2026-12", "fr", t)).toBe("Décembre 2026")
    expect(periodLabel("2026-01", "de", t)).toBe("Januar 2026")
  })

  it("goes through the translations for a quarter", () => {
    expect(periodLabel("2026-Q4", "fr", t)).toBe("quarter label")
    expect(t).toHaveBeenCalledWith("settings.cashedRevenue.periods.quarter", { quarter: "4", year: "2026" })
  })
})
