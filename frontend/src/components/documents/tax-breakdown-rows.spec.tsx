import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { TaxBreakdownRows } from "./tax-breakdown-rows"

vi.mock("@/hooks/queries", () => ({ useCompany: vi.fn() }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { useCompany } from "@/hooks/queries"

const ENTRIES = [{ ratePercent: 7.25, baseMinor: 10000, vatMinor: 725 }]

function renderFor(taxSystemKind: string | undefined) {
  vi.mocked(useCompany).mockReturnValue({ data: { taxSystemKind } } as ReturnType<typeof useCompany>)
  render(
    <dl>
      <TaxBreakdownRows entries={ENTRIES} currency="USD" />
    </dl>,
  )
}

describe("<TaxBreakdownRows>", () => {
  it("names a sales tax in a sales tax country", () => {
    renderFor("SALES_TAX")
    expect(screen.getByText("documents.totals.salesTax")).toBeInTheDocument()
  })

  it("names VAT elsewhere", () => {
    renderFor("VAT")
    expect(screen.getByText("documents.totals.vat")).toBeInTheDocument()
  })
})
