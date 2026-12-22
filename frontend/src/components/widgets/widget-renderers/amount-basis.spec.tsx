import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { jsonResponse } from "@/test/json-response"
import { AmountBasisCaption } from "./amount-basis"

function renderFor(taxSystemKind: string) {
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ id: "company-1", taxSystemKind })))
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AmountBasisCaption basis="exclVat" dataCy="basis" />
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

  it("keeps VAT for the others", () => {
    renderFor("VAT")

    expect(screen.getByText("excl. VAT")).toBeInTheDocument()
  })
})
