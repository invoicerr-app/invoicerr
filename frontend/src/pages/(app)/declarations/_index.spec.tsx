import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"
import { jsonResponse } from "@/test/json-response"

import DeclarationsPage from "./index"

const notRequired = {
  id: "evt-1",
  documentId: "doc-1",
  typeId: "invoice",
  displayNumber: "INV-1",
  providerId: "fr-pa",
  countryCode: "FR",
  statusCode: "report:not-required",
  statusText: null,
  reason: "This obligation starts on 2026-09-01 at the earliest.",
  observedAt: "2026-12-28T10:00:00.000Z",
}

afterEach(() => vi.unstubAllGlobals())

describe("<DeclarationsPage> with a declaration that is not required", () => {
  it("names the status and shows its reason as ordinary text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          declarations: [notRequired],
          pageCount: 1,
          statusCodes: ["report:not-required"],
          hasObligation: true,
        }),
      ),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PageHeaderProvider>
          <DeclarationsPage />
        </PageHeaderProvider>
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId("declaration-status-badge")).toHaveTextContent("Not required")
    const reason = screen.getByTestId("declaration-error")
    expect(reason).toHaveClass("text-muted-foreground")
    expect(reason).not.toHaveClass("text-destructive")
    expect(screen.getByRole("columnheader", { name: "Reason" })).toBeInTheDocument()
  })
})

describe("<DeclarationsPage> with a failed payment declaration", () => {
  it("names the payment and shows the whole reason", async () => {
    const reason = `To check: ${"the platform may already hold this payment. ".repeat(6)}`
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          declarations: [
            {
              ...notRequired,
              statusCode: "report:failed",
              reason,
              payment: { amountMinor: 12000, currency: "EUR", paidAt: "2026-10-05", cancelled: false },
            },
          ],
          pageCount: 1,
          statusCodes: ["report:failed"],
          hasObligation: true,
        }),
      ),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PageHeaderProvider>
          <DeclarationsPage />
        </PageHeaderProvider>
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId("declaration-payment")).toHaveTextContent("120.00")
    expect(screen.getByTestId("declaration-error")).toHaveTextContent(reason.trim())
  })
})
