/**
 * `mapRow`'s own closed-set coercions - an EMPTY cell defaults (COMPANY/BUSINESS/not-a-supplier/no
 * date), any OTHER unrecognised value is a `shapeErrors` entry naming the column and the value,
 * never a silent guess. See `mapRow`'s own header for why (the exact "Individuel" -> COMPANY,
 * "25/09/2020" -> dropped/misread failure modes this replaces).
 */
import { describe, expect, it } from "vitest"

import { mapRow } from "./client-rows"

const HEADERS = ["type", "kind", "isSupplier", "name", "foundedAt", "currency", "country", "countryCode"]

function row(cells: Partial<Record<(typeof HEADERS)[number], string>>) {
  return mapRow(
    HEADERS,
    HEADERS.map((h) => cells[h] ?? ""),
    2,
  )
}

describe("mapRow - type", () => {
  it("defaults an empty cell to COMPANY", () => {
    expect(row({}).wire.type).toBe("COMPANY")
    expect(row({}).shapeErrors).toEqual([])
  })
  it("accepts COMPANY/INDIVIDUAL case-insensitively", () => {
    expect(row({ type: "individual" }).wire.type).toBe("INDIVIDUAL")
  })
  it("rejects an unrecognised value instead of silently defaulting to COMPANY", () => {
    const { wire, shapeErrors } = row({ type: "Individuel" })
    expect(wire.type).toBeUndefined()
    expect(shapeErrors).toEqual([
      { key: "documents.messages.clientImport.unknownType", params: { value: "Individuel" } },
    ])
  })
})

describe("mapRow - kind", () => {
  it("defaults an empty cell to BUSINESS", () => {
    expect(row({}).wire.kind).toBe("BUSINESS")
  })
  it("rejects an unrecognised value", () => {
    const { shapeErrors } = row({ kind: "Public" })
    expect(shapeErrors).toEqual([
      { key: "documents.messages.clientImport.unknownKind", params: { value: "Public" } },
    ])
  })
})

describe("mapRow - isSupplier", () => {
  it("defaults an empty cell to false", () => {
    expect(row({}).wire.isSupplier).toBe(false)
  })
  it.each(["true", "1", "yes", "vrai", "oui", "TRUE"])("accepts %s as true", (value) => {
    expect(row({ isSupplier: value }).wire.isSupplier).toBe(true)
  })
  it.each(["false", "0", "no", "non", "faux"])("accepts %s as false", (value) => {
    expect(row({ isSupplier: value }).wire.isSupplier).toBe(false)
  })
  it("rejects an unrecognised value", () => {
    const { shapeErrors } = row({ isSupplier: "maybe" })
    expect(shapeErrors).toEqual([
      { key: "documents.messages.clientImport.unknownBoolean", params: { value: "maybe" } },
    ])
  })
})

describe("mapRow - foundedAt", () => {
  it("leaves an empty cell undefined", () => {
    expect(row({}).wire.foundedAt).toBeUndefined()
  })
  it("accepts YYYY-MM-DD", () => {
    expect(row({ foundedAt: "2020-09-25" }).wire.foundedAt).toBe("2020-09-25")
  })
  it("rejects a DD/MM/YYYY value instead of guessing an order", () => {
    const { wire, shapeErrors } = row({ foundedAt: "25/09/2020" })
    expect(wire.foundedAt).toBeUndefined()
    expect(shapeErrors).toEqual([
      { key: "documents.messages.clientImport.invalidDate", params: { value: "25/09/2020" } },
    ])
  })
  it("rejects a calendar-invalid YYYY-MM-DD value", () => {
    const { shapeErrors } = row({ foundedAt: "2020-13-40" })
    expect(shapeErrors).toEqual([
      { key: "documents.messages.clientImport.invalidDate", params: { value: "2020-13-40" } },
    ])
  })
})

describe("mapRow - currency", () => {
  it("leaves an empty cell undefined", () => {
    expect(row({}).wire.currency).toBeUndefined()
  })
  it("accepts a known ISO 4217 code case-insensitively", () => {
    expect(row({ currency: "eur" }).wire.currency).toBe("EUR")
  })
  it("says that a retired code is no longer in force", () => {
    const { shapeErrors } = row({ currency: "hrk" })
    expect(shapeErrors).toEqual([
      { key: "documents.messages.clientImport.retiredCurrency", params: { value: "hrk" } },
    ])
  })
  it("rejects an unknown code", () => {
    const { shapeErrors } = row({ currency: "ZZZ" })
    expect(shapeErrors).toEqual([
      { key: "documents.messages.clientImport.unknownCurrency", params: { value: "ZZZ" } },
    ])
  })
})
