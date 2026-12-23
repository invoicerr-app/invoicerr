import { render, screen } from "@testing-library/react"
import { FormProvider, useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

import { DocumentTotals } from "./document-totals"
import type { DocumentTypeDescriptor } from "./types"

vi.mock("@/hooks/queries", () => ({
  useCompany: vi.fn(() => ({ data: { taxSystemKind: "SALES_TAX" } })),
}))

const QUOTE = {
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
        { key: "quantity", kind: "number", label: "Qty" },
        { key: "unitPrice", kind: "money", label: "Unit price", currencyField: "currency" },
        { key: "vatRate", kind: "select", label: "Rate", options: [{ value: "7.25", label: "7.25%" }] },
        { key: "option", kind: "text", label: "Option" },
      ],
    },
  ],
} as unknown as DocumentTypeDescriptor

function QuoteWithOptions() {
  const form = useForm({
    defaultValues: {
      currency: "USD",
      lines: [
        { quantity: 1, unitPrice: 100, vatRate: "7.25", option: "Basic" },
        { quantity: 1, unitPrice: 300, vatRate: "7.25", option: "Premium" },
      ],
    },
  })
  return (
    <FormProvider {...form}>
      <DocumentTotals descriptor={QUOTE} />
    </FormProvider>
  )
}

describe("<DocumentTotals> on a quote with options", () => {
  it("labels every option's rate as sales tax for a company that levies one", () => {
    render(<QuoteWithOptions />)

    expect(screen.getAllByText(/^Sales tax 7\.25% on /)).toHaveLength(2)
    expect(screen.queryByText(/VAT/)).not.toBeInTheDocument()
  })
})
