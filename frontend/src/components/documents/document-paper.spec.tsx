import { render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { DocumentPaper } from "./document-paper"
import type { DocumentTypeDescriptor } from "./types"

const seller = vi.hoisted(() => ({ company: undefined as Record<string, unknown> | undefined }))

vi.mock("@/hooks/queries", () => ({
  useCompany: () => ({ data: seller.company }),
  useReferenceResolve: () => ({ data: undefined, isLoading: false }),
  downloadAttachment: vi.fn(),
}))

const descriptor = {
  id: "quote",
  label: "Quote",
  actions: [],
  fields: [
    { key: "currency", kind: "select", label: "Currency", options: [] },
    {
      key: "lines",
      kind: "array",
      label: "Lines",
      fields: [
        { key: "description", kind: "text", label: "Designation" },
        { key: "quantity", kind: "number", label: "Qty" },
        { key: "unitPrice", kind: "money", label: "Unit price", currencyField: "currency" },
        { key: "vatRate", kind: "select", label: "VAT", options: [{ value: "19", label: "19%" }] },
        { key: "option", kind: "text", label: "Option" },
      ],
    },
  ],
} as unknown as DocumentTypeDescriptor

const optionLines = [
  { description: "Premium", quantity: 3, unitPrice: 100, vatRate: "19", option: "A" },
  { description: "Basic", quantity: 1, unitPrice: 50, vatRate: "7", option: "B" },
]

function grossTexts() {
  return screen.getAllByTestId("document-paper-gross").map((node) => node.textContent ?? "")
}

describe("<DocumentPaper> on a quote with options", () => {
  it("shows one total per option and never their sum", () => {
    render(<DocumentPaper descriptor={descriptor} data={{ currency: "EUR", lines: optionLines }} />)

    const totals = grossTexts()
    expect(totals).toHaveLength(2)
    expect(totals[0]).toContain("357")
    expect(totals[1]).toContain("53")
    expect(screen.getByTestId("document-paper")).not.toHaveTextContent("410")
  })

  it("lists the common lines first, without a total, and counts them in every option", () => {
    const lines = [...optionLines, { description: "Setup", quantity: 1, unitPrice: 100, vatRate: "19" }]
    render(<DocumentPaper descriptor={descriptor} data={{ currency: "EUR", lines }} />)

    const [common, optionA] = screen.getByTestId("document-paper").querySelectorAll("tbody")
    expect(within(common as HTMLElement).getByText("Setup")).toBeInTheDocument()
    expect(within(common as HTMLElement).queryByTestId("document-paper-gross")).not.toBeInTheDocument()
    expect(within(optionA as HTMLElement).getByText("Premium")).toBeInTheDocument()
    expect(grossTexts()[0]).toContain("476")
    expect(screen.getAllByText("Total (including common lines)")).toHaveLength(2)
  })
})

describe("<DocumentPaper> seller address", () => {
  afterEach(() => {
    seller.company = undefined
  })

  const paragraphs = () =>
    Array.from(screen.getByTestId("document-paper").querySelectorAll("header p"), (p) => p.textContent)

  it("prints city, state and ZIP like the PDF, with the second line and the country", () => {
    seller.company = {
      name: "Acme",
      address: "1 Main Ave",
      addressLine2: "Suite 2",
      postalCode: "57104",
      city: "Sioux Falls",
      state: "SD",
      country: "United States",
      countryCode: "US",
    }
    render(<DocumentPaper descriptor={descriptor} data={{}} />)

    expect(paragraphs()).toEqual(
      expect.arrayContaining(["1 Main Ave", "Suite 2", "Sioux Falls, SD 57104", "United States"]),
    )
  })

  it("keeps the postal code first when there is no state", () => {
    seller.company = {
      name: "Acme",
      address: "1 rue X",
      postalCode: "75001",
      city: "Paris",
      country: "France",
    }
    render(<DocumentPaper descriptor={descriptor} data={{}} />)

    expect(paragraphs()).toEqual(expect.arrayContaining(["75001 Paris", "France"]))
  })
})
