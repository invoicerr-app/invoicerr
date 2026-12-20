import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { DOCUMENT_LANGUAGE_CODES } from "./countries"
import { currencies } from "@/lib/constants/currencies"
import { countryCodes } from "@/lib/constants/countries"
import {
  companyDefaultsForCountry,
  currencyForCountry,
  DOCUMENT_LOCALES,
  documentLanguageForCountry,
  documentLocaleForCountry,
  postalCodeRuleForCountry,
  subdivisionsForCountry,
} from "./countries"
import reference from "./countries.json"
import subdivisions from "./subdivisions.json"

const BACKEND_COUNTRIES_DIR = join(__dirname, "../../../../backend/src/modules/documents/countries/data")

interface BackendCountryFile {
  countryCode: string
  policy?: { domesticInvoiceCurrency?: { currency: string } }
  vatCurrency?: { rule: { nationalCurrency: string } }
}

function backendCountryFiles(): BackendCountryFile[] {
  return readdirSync(BACKEND_COUNTRIES_DIR)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(BACKEND_COUNTRIES_DIR, name), "utf8")) as BackendCountryFile)
}

describe("documentLanguageForCountry", () => {
  it.each([
    ["FR", "fr"],
    ["PL", "pl"],
    ["IT", "it"],
    ["PT", "pt"],
    ["DE", "de"],
    ["AT", "de"],
    ["BR", "pt"],
    ["US", "en"],
    ["LU", "fr"],
  ])("suggests a language for %s", (countryCode, language) => {
    expect(documentLanguageForCountry(countryCode)).toBe(language)
  })

  it.each(["BE", "CH", "NL", "SE", "ZZ"])("suggests nothing for %s", (countryCode) => {
    expect(documentLanguageForCountry(countryCode)).toBeUndefined()
  })

  it.each([undefined, null, "", "   "])("suggests nothing for a missing country code (%j)", (countryCode) => {
    expect(documentLanguageForCountry(countryCode)).toBeUndefined()
  })

  it("is case-insensitive", () => {
    expect(documentLanguageForCountry("pl")).toBe("pl")
  })

  it("only ever names a language documents can be rendered in", () => {
    const languages = Object.values(reference).flatMap((entry) =>
      "documentLanguage" in entry ? [entry.documentLanguage] : [],
    )
    expect(
      languages.filter((language) => !DOCUMENT_LANGUAGE_CODES.some((code) => code === language)),
    ).toEqual([])
  })
})

describe("currencyForCountry", () => {
  it.each([
    ["DE", "EUR"],
    ["PL", "PLN"],
    ["GB", "GBP"],
    ["ch", "CHF"],
  ])("resolves %s to %s", (countryCode, currency) => {
    expect(currencyForCountry(countryCode)).toBe(currency)
  })

  it("resolves nothing for an unknown or missing country code", () => {
    expect(currencyForCountry("ZZ")).toBeUndefined()
    expect(currencyForCountry(undefined)).toBeUndefined()
  })

  it("covers every country the country picker offers, with a currency the currency picker offers", () => {
    expect(countryCodes.filter((code) => !currencyForCountry(code))).toEqual([])
    const unknown = Object.values(reference).filter((entry) => !(entry.currency in currencies))
    expect(unknown).toEqual([])
  })

  it("agrees with the domestic currency of every backend country file", () => {
    const files = backendCountryFiles()
    expect(files.length).toBeGreaterThan(0)
    // A file with neither fact declares no domestic currency (backend country-policy/schema.ts,
    // `domesticInvoiceCurrency`: absence means "no rule found"), so there is nothing to agree with.
    // us.json is one: sales tax, no VAT, no federal currency rule.
    const declared = files.flatMap((file) => {
      const backend =
        file.policy?.domesticInvoiceCurrency?.currency ?? file.vatCurrency?.rule.nationalCurrency
      return backend ? [{ countryCode: file.countryCode, backend }] : []
    })
    expect(declared.length).toBeGreaterThan(0)
    const disagreements = declared.flatMap(({ countryCode, backend }) => {
      const frontend = currencyForCountry(countryCode)
      return backend === frontend ? [] : [{ countryCode, backend, frontend }]
    })
    expect(disagreements).toEqual([])
  })
})

describe("companyDefaultsForCountry", () => {
  it("starts a United States company in USD with en-US documents", () => {
    expect(companyDefaultsForCountry("US")).toEqual({ currency: "USD", documentLocale: "en-US" })
  })

  it("gives a country with no document locale its currency and a null locale", () => {
    expect(companyDefaultsForCountry("FR")).toEqual({ currency: "EUR", documentLocale: null })
  })

  it("sends no currency for an unknown country, so the server default applies", () => {
    expect(companyDefaultsForCountry(undefined)).toEqual({ documentLocale: null })
    expect(companyDefaultsForCountry("ZZ")).toEqual({ documentLocale: null })
  })
})

describe("address and locale reference", () => {
  const entries = Object.entries(reference) as [
    string,
    { documentLocale?: string; postalCode?: { pattern: string; example: string } },
  ][]

  it("only declares canonical locales the document locale picker offers", () => {
    for (const [code, entry] of entries) {
      if (!entry.documentLocale) continue
      expect(Intl.getCanonicalLocales(entry.documentLocale), code).toEqual([entry.documentLocale])
      expect(DOCUMENT_LOCALES, code).toContain(entry.documentLocale)
      expect(documentLocaleForCountry(code.toLowerCase())).toBe(entry.documentLocale)
    }
  })

  it("accepts its own postal code examples and rejects a malformed code", () => {
    for (const [code, entry] of entries) {
      if (!entry.postalCode) continue
      expect(postalCodeRuleForCountry(code)).toEqual(entry.postalCode)
      for (const example of entry.postalCode.example.split(",").map((value) => value.trim())) {
        expect(new RegExp(entry.postalCode.pattern).test(example), `${code} ${example}`).toBe(true)
      }
      expect(new RegExp(entry.postalCode.pattern).test("!!"), code).toBe(false)
    }
  })

  it("lists each subdivision once, for a country the country picker offers", () => {
    for (const [code, list] of Object.entries(subdivisions)) {
      expect(countryCodes, code).toContain(code)
      expect(subdivisionsForCountry(code)).toEqual(list)
      const codes = list.map((subdivision) => subdivision.code)
      expect(new Set(codes).size, code).toBe(codes.length)
      for (const subdivision of list) {
        expect(subdivision.name.trim(), `${code} ${subdivision.code}`).not.toBe("")
      }
    }
  })

  it("resolves no subdivisions, locale or postal code rule for a missing country code", () => {
    expect(subdivisionsForCountry(undefined)).toBeUndefined()
    expect(documentLocaleForCountry("")).toBeUndefined()
    expect(postalCodeRuleForCountry(null)).toBeUndefined()
  })
})
