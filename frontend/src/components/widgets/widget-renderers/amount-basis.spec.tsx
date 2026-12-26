import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useCompany } from "@/hooks/queries"
import { jsonResponse } from "@/test/json-response"
import { AmountBasisCaption } from "./amount-basis"

/** Shows when the company has arrived, in the same render as the caption reads it. */
function CompanyLoaded() {
  return useCompany().data ? <span>company loaded</span> : null
}

function renderFor(taxSystemKind: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ id: "company-1", taxSystemKind })),
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AmountBasisCaption basis="exclVat" dataCy="basis" />
      <CompanyLoaded />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("AmountBasisCaption", () => {
  it("names a sales tax for a company whose country levies one", async () => {
    renderFor("SALES_TAX")

    expect(await screen.findByText("excl. sales tax")).toBeInTheDocument()
  })

  it("keeps VAT for the others", async () => {
    renderFor("VAT")
    await screen.findByText("company loaded")

    expect(screen.getByText("excl. VAT")).toBeInTheDocument()
  })
})
