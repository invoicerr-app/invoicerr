import { render, screen } from "@testing-library/react"
import { FormProvider, useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

import { linesDescriptor, OPTION_FIELD } from "@/test/lines-descriptor"
import { DocumentTotals } from "./document-totals"

vi.mock("@/hooks/queries", () => ({
  useCompany: vi.fn(() => ({ data: { taxSystemKind: "SALES_TAX" } })),
}))

const QUOTE = { ...linesDescriptor("7.25", OPTION_FIELD), id: "quote", label: "Quote" }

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
