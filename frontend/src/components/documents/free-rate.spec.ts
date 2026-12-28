import { describe, expect, it } from "vitest"

import { filterSelectOptions, selectLabelOptions } from "./field-renderers/select-options"
import { parseFreeRate, withFreeRates } from "./free-rate"
import { buildZodSchema } from "./schema"
import type { DocumentFieldDescriptor } from "./types"

const rate: DocumentFieldDescriptor = {
  key: "vatRate",
  kind: "select",
  label: "VAT rate",
  allowCustomValue: true,
  options: [
    { value: "standard", label: "20% - Standard" },
    { value: "reduced", label: "5.5% - Reduced" },
  ],
  legacyOptions: [
    { value: "20", label: "20% - Standard" },
    { value: "5.5", label: "5.5% - Reduced" },
  ],
}
const lines: DocumentFieldDescriptor = { key: "lines", kind: "array", label: "Lines", fields: [rate] }
const [freeLines] = withFreeRates([lines], "help")
const free = freeLines.fields?.[0] ?? rate
const accepts = (field: DocumentFieldDescriptor, vatRate: string) =>
  buildZodSchema([field]).safeParse({ vatRate }).success

describe("parseFreeRate", () => {
  it.each([
    ["19,6", "19.6"],
    ["20.00", "20"],
    [" 8 % ", "8"],
    ["0", "0"],
    ["101", null],
    ["-1", null],
    ["standard", null],
  ])("reads %s as %s", (text, expected) => {
    expect(parseFreeRate(text)).toBe(expected)
  })
})

describe("free rate fields", () => {
  it("accept an unlisted rate only once opened", () => {
    expect(accepts(rate, "19.6")).toBe(false)
    expect(accepts(free, "19.6")).toBe(true)
    expect(accepts(free, "101")).toBe(false)
    expect(accepts(free, "abc")).toBe(false)
  })

  it("name a stored unlisted rate, and offer a typed one", () => {
    expect(selectLabelOptions(free, "19.6")).toContainEqual({ value: "19.6", label: "19.6%" })
    expect(filterSelectOptions(free, "8,5")).toEqual([{ value: "8.5", label: "8.5%" }])
    expect(filterSelectOptions(rate, "8,5")).toEqual([])
  })

  it("find the listed entry of a rate typed another way", () => {
    expect(filterSelectOptions(free, "5,50")).toEqual([{ value: "reduced", label: "5.5% - Reduced" }])
  })
})
