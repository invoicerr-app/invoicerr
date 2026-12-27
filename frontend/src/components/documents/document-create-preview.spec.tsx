import { render, screen } from "@testing-library/react"
import { FormProvider, useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

import { DocumentFooterTotal } from "./document-create-preview"
import { DocumentPaper } from "./document-paper"
import { LineRoundingContext } from "./line-rounding"
import type { DocumentTypeDescriptor } from "./types"

const { source, invoice } = vi.hoisted(() => ({
  // A price whose rounding changes the total: 100 x 0.125 is 12.50, 100 x 0.13 is 13.00.
  source: { currency: "EUR", lines: [{ $rowId: "row-1", quantity: 100, unitPrice: 0.125 }] },
  invoice: {
    id: "invoice",
    label: "Invoice",
    actions: [],
    fields: [
      { key: "currency", kind: "select", label: "Currency", options: [] },
      {
        key: "lines",
        kind: "array",
        label: "Lines",
        fields: [
          { key: "quantity", kind: "number", label: "Qty" },
          { key: "unitPrice", kind: "money", label: "Unit price", currencyField: "currency" },
        ],
      },
    ],
  },
}))

vi.mock("@/hooks/queries", () => ({
  useCompany: () => ({ data: undefined }),
  useDocumentType: () => ({ data: invoice }),
  useReferenceFields: () => ({ data: source }),
  useReferenceResolve: () => ({ data: undefined, isLoading: false }),
  downloadAttachment: vi.fn(),
}))

const creditNote = {
  id: "credit-note",
  label: "Credit note",
  actions: [],
  fields: [
    { key: "invoice", kind: "reference", label: "Invoice", entity: "invoice" },
    {
      key: "correctedLines",
      kind: "rowSelection",
      label: "Corrected lines",
      sourceField: "invoice",
      sourceEntity: "invoice",
      sourceArrayField: "lines",
    },
  ],
} as unknown as DocumentTypeDescriptor

function Footer() {
  const form = useForm({ defaultValues: { invoice: "inv-1", correctedLines: ["row-1"] } })
  return (
    <FormProvider {...form}>
      <DocumentFooterTotal descriptor={creditNote} />
    </FormProvider>
  )
}

describe("linked lines on a record whose totals use the rounded unit price", () => {
  it("totals them that way on the sheet", () => {
    render(
      <LineRoundingContext.Provider value>
        <DocumentPaper
          descriptor={creditNote}
          data={{}}
          linkedLines={{ descriptor: invoice as unknown as DocumentTypeDescriptor, data: source }}
        />
      </LineRoundingContext.Provider>,
    )

    expect(screen.getByTestId("document-paper-gross")).toHaveTextContent("13.00")
  })

  it("totals them that way in the footer", () => {
    render(
      <LineRoundingContext.Provider value>
        <Footer />
      </LineRoundingContext.Provider>,
    )

    expect(screen.getByTestId("document-create-footer-total")).toHaveTextContent("13.00")
  })
})
