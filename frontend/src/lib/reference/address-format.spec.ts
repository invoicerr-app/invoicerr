import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { postalCodeRuleForCountry, subdivisionsForCountry } from "./countries"

const BACKEND_COUNTRIES_DIR = join(__dirname, "../../../../backend/src/modules/documents/countries/data")

interface BackendCountryFile {
  countryCode: string
  addressFormat?: { postalCode: { pattern: string; example: string }; subdivisions: string[] }
}

describe("address formats the API enforces", () => {
  it("are the ones the forms enforce", () => {
    const files = readdirSync(BACKEND_COUNTRIES_DIR)
      .filter((name) => name.endsWith(".json"))
      .map(
        (name) => JSON.parse(readFileSync(join(BACKEND_COUNTRIES_DIR, name), "utf8")) as BackendCountryFile,
      )
    for (const { countryCode, addressFormat } of files) {
      if (!addressFormat) continue
      expect(addressFormat.postalCode, countryCode).toEqual(postalCodeRuleForCountry(countryCode))
      expect(addressFormat.subdivisions, countryCode).toEqual(
        subdivisionsForCountry(countryCode)?.map((entry) => entry.code),
      )
    }
  })

  it("includes US military postal state codes AA, AE and AP", () => {
    const codes = subdivisionsForCountry("US")?.map((entry) => entry.code) ?? []
    expect(codes).toEqual(expect.arrayContaining(["AA", "AE", "AP"]))
  })
})
