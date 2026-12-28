import { render, screen } from "@testing-library/react"
import type React from "react"
import { FormProvider, useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

import { DocumentFooterTotal, DocumentLivePreview } from "./document-create-preview"
import type { DocumentTypeDescriptor } from "./types"

const { source, invoice } = vi.hoisted(() => ({
  // An invoice issued under the old rounding, at a price where the rule changes the total:
  // 100 x 0.125 is 12.50, 100 x 0.13 is 13.00.
  source: {
    currency: "EUR",
    linePriceRoundedFirst: true,
    lines: [{ $rowId: "row-1", quantity: 100, unitPrice: 0.125 }],
  },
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

function CreationScreen({ children }: Readonly<{ children: React.ReactNode }>) {
  const form = useForm({ defaultValues: { invoice: "inv-1", correctedLines: ["row-1"] } })
  return <FormProvider {...form}>{children}</FormProvider>
}

describe("linked lines of an invoice whose totals use the rounded unit price", () => {
  it("are totalled and priced that way on the sheet", () => {
    render(
      <CreationScreen>
        <DocumentLivePreview descriptor={creditNote} />
      </CreationScreen>,
    )

    expect(screen.getByTestId("document-paper-gross")).toHaveTextContent("13.00")
    expect(screen.getByTestId("document-paper")).toHaveTextContent("0.13")
  })

  it("are totalled that way in the footer", () => {
    render(
      <CreationScreen>
        <DocumentFooterTotal descriptor={creditNote} />
      </CreationScreen>,
    )

    expect(screen.getByTestId("document-create-footer-total")).toHaveTextContent("13.00")
  })
})
