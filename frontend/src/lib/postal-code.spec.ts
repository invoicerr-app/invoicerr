import { describe, expect, it } from "vitest"

import { isValidPostalCode } from "./postal-code"

describe("isValidPostalCode", () => {
  it("accepts a lowercase UK or NL code — the field is never uppercased on input", () => {
    expect(isValidPostalCode("sw1a 1aa")).toBe(true)
    expect(isValidPostalCode("1234 ab")).toBe(true)
  })

  it("accepts blank — a country with no postal code system must be able to leave it empty", () => {
    expect(isValidPostalCode("")).toBe(true)
    expect(isValidPostalCode(null)).toBe(true)
    expect(isValidPostalCode(undefined)).toBe(true)
  })

  it("still rejects something that plainly isn't a postal code", () => {
    expect(isValidPostalCode("a")).toBe(false)
    expect(isValidPostalCode("!!!!!")).toBe(false)
  })

  it("holds a United States code to ZIP or ZIP+4", () => {
    expect(isValidPostalCode("94105", "US")).toBe(true)
    expect(isValidPostalCode("94105-1234", "us")).toBe(true)
    expect(isValidPostalCode(" 94105 ", "US")).toBe(true)
    expect(isValidPostalCode("9410", "US")).toBe(false)
    expect(isValidPostalCode("94105-12", "US")).toBe(false)
    expect(isValidPostalCode("SW1A 1AA", "US")).toBe(false)
  })

  it("keeps the loose check for a country with no rule", () => {
    expect(isValidPostalCode("SW1A 1AA", "GB")).toBe(true)
    expect(isValidPostalCode("75001", "FR")).toBe(true)
  })

  it("accepts blank for a country with a rule", () => {
    expect(isValidPostalCode("", "US")).toBe(true)
  })
})
