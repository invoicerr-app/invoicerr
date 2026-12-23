import { render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { DocumentPaper } from "./document-paper"
import type { DocumentTypeDescriptor } from "./types"

vi.mock("@/hooks/queries", () => ({
  useCompany: () => ({ data: undefined }),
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
