import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"
import Clients from "@/pages/(app)/clients"
import { jsonResponse } from "@/test/json-response"

// The dialogs are closed throughout and ask for data this spec does not serve.
vi.mock("./client-upsert", () => ({ ClientUpsert: () => null }))
vi.mock("./client-view", () => ({ ClientViewDialog: () => null }))
vi.mock("./client-payment-methods", () => ({ ClientPaymentMethodsDialog: () => null }))
vi.mock("./client-import-dialog", () => ({ ClientImportDialog: () => null }))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("clients list empty state", () => {
  it("never claims there are no clients while an unmatched search is being cleared", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          pageCount: 0,
          counts: { all: 3, active: 3, inactive: 0, suppliers: 0 },
          clients: [],
        }),
      ),
    )
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PageHeaderProvider>
            <Clients />
          </PageHeaderProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const search = screen.getByTestId("clients-search")

    fireEvent.change(search, { target: { value: "zzz" } })
    expect(await screen.findByText("No clients found")).toBeInTheDocument()
    fireEvent.change(search, { target: { value: "" } })

    expect(screen.queryByText("No clients yet")).not.toBeInTheDocument()
  })
})
