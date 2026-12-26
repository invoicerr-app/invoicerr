import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { formatDate } from "@/lib/format"
import ClientPortalDashboard from "@/pages/portal/index"

vi.mock("@/hooks/use-portal-fetch", () => ({
  getPortalToken: () => "token",
  clearPortalToken: vi.fn(),
  portalFetch: vi.fn(),
}))

vi.mock("@/hooks/queries", () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    usePortalProfile: () => ({ data: { clientName: "Client", companyName: "Acme" } }),
    usePortalStatement: () => ({ data: { totals: [], documents: [] }, refetch: vi.fn() }),
    usePortalQuotes: () => ({
      data: [
        {
          id: "quote-1",
          displayNumber: "Q-1",
          status: "sent",
          issueDate: "2026-12-02",
          amountMinor: 1000,
          currency: "EUR",
          optionCount: 0,
          canRespond: false,
        },
      ],
    }),
    useRefusePortalQuote: mutation,
    useRequestPortalQuoteSignature: mutation,
  }
})

describe("client portal quote rows", () => {
  it("shows the issue date in the visitor's format, on its own calendar day", () => {
    render(
      <MemoryRouter>
        <ClientPortalDashboard />
      </MemoryRouter>,
    )

    expect(screen.getByText(formatDate(new Date(2026, 11, 2)))).toBeInTheDocument()
    expect(screen.queryByText("2026-12-02")).not.toBeInTheDocument()
  })
})
