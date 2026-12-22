import { describe, expect, it } from "vitest"

import { localizeMonthLabels } from "./time-series-widget"

describe("localizeMonthLabels", () => {
  const points = [{ key: "2026-12", label: "Dec 26", value: 3 }]

  it("names the month in the reader's language", () => {
    expect(localizeMonthLabels(points, "fr")[0].label).toBe("déc. 26")
    expect(localizeMonthLabels(points, "en-US")[0].label).toBe("Dec 26")
  })

  it("keeps the label of a point that carries no month key", () => {
    expect(localizeMonthLabels([{ label: "Week 3", value: 1 }], "fr")[0].label).toBe("Week 3")
  })
})
