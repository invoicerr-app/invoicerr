import { describe, expect, it } from "vitest"

import { identifierFailsPattern } from "./identifier-rows"

const siret = { scheme: "SIRET", pattern: "^\\d{14}$" }
const none = new Map<string, string>()

describe("identifierFailsPattern", () => {
  it("flags a filled value that does not match the pattern", () => {
    expect(identifierFailsPattern(siret, "123", none)).toBe(true)
  })

  it("accepts a value that matches the pattern", () => {
    expect(identifierFailsPattern(siret, "12345678901234", none)).toBe(false)
  })

  it("leaves empty values to the required check", () => {
    expect(identifierFailsPattern(siret, undefined, none)).toBe(false)
    expect(identifierFailsPattern(siret, "  ", none)).toBe(false)
  })

  it("never checks VAT or a scheme without pattern", () => {
    expect(identifierFailsPattern({ scheme: "VAT", pattern: "^X$" }, "FR123", none)).toBe(false)
    expect(identifierFailsPattern({ scheme: "SIRET" }, "abc", none)).toBe(false)
  })

  it("grandfathers the value already on file", () => {
    expect(identifierFailsPattern(siret, "123", new Map([["SIRET", "123"]]))).toBe(false)
  })

  it("never blocks on an invalid pattern", () => {
    expect(identifierFailsPattern({ scheme: "X", pattern: "(" }, "abc", none)).toBe(false)
  })
})
