import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { DocumentFieldValue } from "@/components/documents/field-value"
import { selectLabelOptions } from "./field-renderers/select-options"
import type { DocumentFieldDescriptor } from "./types"

function rateField(catalog: [id: string, rate: string, label: string][]): DocumentFieldDescriptor {
  return {
    key: "vatRate",
    kind: "select",
    label: "VAT rate",
    allowCustomValue: true,
    options: catalog.map(([value, , label]) => ({ value, label })),
    legacyOptions: catalog.map(([, value, label]) => ({ value, label })),
  }
}

const oneZero = rateField([
  ["standard", "20", "20% - Standard"],
  ["franchise", "0", "Small business exemption"],
])
const twoZeros = rateField([
  ["exempt", "0", "Exempt"],
  ["export", "0", "Export"],
])

const labelOf = (field: DocumentFieldDescriptor, value: string) =>
  selectLabelOptions(field, value).find((option) => option.value === value)?.label

describe("the label of a stored VAT rate", () => {
  it.each([
    ["0 with one 0% regime", oneZero, "0", "0%"],
    ["0 with several 0% regimes", twoZeros, "0", "0%"],
    ["a rate missing from the catalog", oneZero, "19.6", "19.6%"],
    ["a listed bare rate", oneZero, "20", "20% - Standard"],
    ["a catalog id", oneZero, "franchise", "Small business exemption"],
  ])("names %s", (_case, field, value, label) => {
    expect(labelOf(field, value)).toBe(label)
  })

  it("does not read a value of an ordinary select as a rate", () => {
    const field: DocumentFieldDescriptor = { key: "code", kind: "select", label: "Code", options: [] }
    expect(labelOf(field, "20")).toBeUndefined()
  })

  it.each([
    ["20", "20% - Standard"],
    ["0", "0%"],
    ["19.6", "19.6%"],
  ])("shows %s as %s in a read-only view", (value, label) => {
    const { container } = render(<DocumentFieldValue field={oneZero} value={value} />)
    expect(container.textContent).toBe(label)
  })
})
