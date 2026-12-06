import { afterEach, describe, expect, it } from "vitest"
import i18n from "i18next"

import { formatMajor, formatMinor } from "./money"

// Intl separates figures and symbols with no-break spaces (U+00A0, U+202F in French); the
// assertions compare the visible text.
const plain = (text: string) => text.replace(/[  ]/g, " ")

describe("formatMajor", () => {
  it.each([
    ["en", 642, "EUR", "€642.00"],
    ["fr", 642, "EUR", "642,00 €"],
    ["de", 642, "EUR", "642,00 €"],
    ["en", 1234.5, "USD", "$1,234.50"],
    ["fr", 1234.5, "EUR", "1 234,50 €"],
    ["de", 1234.5, "EUR", "1.234,50 €"],
    ["pl", 1234.5, "PLN", "1234,50 zł"],
    ["en", 1234.5, "JPY", "¥1,235"],
    ["en", 1.5, "KWD", "KWD 1.500"],
    ["de-AT", 1234.5, "EUR", "€ 1.234,50"],
  ])("in %s formats %s %s as %s", (locale, value, currency, expected) => {
    expect(plain(formatMajor(value, currency, locale))).toBe(expected)
  })

  it("keeps the currency's own decimals whatever the locale", () => {
    expect(plain(formatMajor(1234.5, "JPY", "fr"))).toBe("1 235 JPY")
    expect(plain(formatMajor(1.5, "KWD", "fr"))).toBe("1,500 KWD")
  })

  it("prints a placeholder that is not a currency code after the localized number", () => {
    expect(plain(formatMajor(1234.5, "\u2014", "fr"))).toBe("1 234,50 \u2014")
    expect(plain(formatMajor(12, "", "en"))).toBe("12.00")
  })

  it("is what formatMinor prints once the amount is in major units", () => {
    expect(formatMinor(1200, "EUR", "fr")).toBe(formatMajor(12, "EUR", "fr"))
  })
})

describe("formatMajor without an explicit locale", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en")
  })

  it("follows the interface language", async () => {
    expect(plain(formatMajor(642, "EUR"))).toBe("€642.00")
    await i18n.changeLanguage("fr")
    expect(plain(formatMajor(642, "EUR"))).toBe("642,00 €")
  })

  it("keeps the detected region of the interface language", async () => {
    await i18n.changeLanguage("de-AT")
    expect(plain(formatMajor(1234.5, "EUR"))).toBe("€ 1.234,50")
  })
})
