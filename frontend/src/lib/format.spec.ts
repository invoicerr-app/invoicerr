import { afterEach, describe, expect, it } from "vitest"
import i18n from "i18next"

import { formatDate, formatDateTime, formatShortDate } from "./format"

const AT = "2026-11-07T14:05:00Z"

describe("date formatting", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en")
  })

  it("orders the date the way the interface language does", () => {
    expect(formatDate(AT, "en-US")).toBe("11/7/2026")
    expect(formatDate(AT, "fr")).toBe("07/11/2026")
    expect(formatDate(AT, "de")).toBe("7.11.2026")
  })

  it("names the month in the interface language", () => {
    expect(formatShortDate(AT, "en")).toBe("Nov 7, 2026")
    expect(formatShortDate(AT, "fr")).toBe("7 nov. 2026")
  })

  it("follows the interface language when no locale is given", async () => {
    await i18n.changeLanguage("fr")
    expect(formatDate(AT)).toBe("07/11/2026")
    expect(formatDateTime(AT)).toBe(new Date(AT).toLocaleString("fr"))
  })
})
