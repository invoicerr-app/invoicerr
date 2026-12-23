import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { RowAmountBasis } from "./row-amount-basis"

vi.mock("@/hooks/queries", () => ({ useCompany: vi.fn() }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { useCompany } from "@/hooks/queries"

function renderFor(taxSystemKind: string) {
  vi.mocked(useCompany).mockReturnValue({ data: { taxSystemKind } } as ReturnType<typeof useCompany>)
  render(<RowAmountBasis dataCy="basis" />)
}

describe("<RowAmountBasis>", () => {
  it("says sales tax in a sales tax country", () => {
    renderFor("SALES_TAX")
    expect(screen.getByText("documents.list.amountInclSalesTax")).toBeInTheDocument()
  })

  it("says VAT elsewhere", () => {
    renderFor("VAT")
    expect(screen.getByText("documents.list.amountInclVat")).toBeInTheDocument()
  })
})
