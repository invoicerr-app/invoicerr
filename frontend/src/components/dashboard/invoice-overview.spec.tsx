import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { InvoiceOverviewPanel } from "@/components/dashboard/invoice-overview"
import type { InvoiceOverview } from "@/hooks/queries"
import { jsonResponse } from "@/test/json-response"

const overview: InvoiceOverview = {
  currency: "USD",
  month: "2026-11",
  invoicedThisMonth: 0,
  invoicedLastMonth: 0,
  months: [],
  toChase: [],
  thisWeek: [],
  rejected: [],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("<InvoiceOverviewPanel>", () => {
  it("says the invoiced figure excludes sales tax for a company that levies one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost")
        const isCompany = url.pathname === "/api/company/info"
        return jsonResponse(isCompany ? { taxSystemKind: "SALES_TAX" } : overview)
      }),
    )

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <InvoiceOverviewPanel />
      </QueryClientProvider>,
    )

    expect(await screen.findByText("excl. sales tax")).toBeInTheDocument()
  })
})
