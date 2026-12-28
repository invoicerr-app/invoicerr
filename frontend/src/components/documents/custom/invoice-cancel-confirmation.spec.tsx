import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { InvoiceCancelConfirmation } from "@/components/documents/custom/invoice-cancel-confirmation"
import type { DocumentInstance } from "@/components/documents/types"
import { jsonResponse } from "@/test/json-response"

const INSTANCE = { id: "inv-1", typeId: "invoice", status: "sent", data: {} } as unknown as DocumentInstance
const CHECKBOX = "document-correction-confirm-cancel-restock"

function renderConfirmation(tookStock: boolean) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    jsonResponse({ changed: true }),
  )
  vi.stubGlobal("fetch", fetchMock)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InvoiceCancelConfirmation
        instance={INSTANCE}
        routeId="CANCEL_AND_REPLACE"
        countryCode="FR"
        tookStock={tookStock}
        onBack={vi.fn()}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  )
  return fetchMock
}

async function confirmAndReadParams(fetchMock: ReturnType<typeof renderConfirmation>) {
  fireEvent.click(screen.getByTestId("document-correction-confirm-cancel-confirm"))
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  return JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).params
}

describe("<InvoiceCancelConfirmation>", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("offers to put the items back in stock, ticked by default", async () => {
    const fetchMock = renderConfirmation(true)

    expect(screen.getByTestId(CHECKBOX)).toBeChecked()
    expect(screen.getByText("Put the items back in stock")).toBeInTheDocument()
    expect(await confirmAndReadParams(fetchMock)).toEqual({ restock: true })
  })

  it("sends restock: false once unticked", async () => {
    const fetchMock = renderConfirmation(true)

    fireEvent.click(screen.getByTestId(CHECKBOX))

    expect(await confirmAndReadParams(fetchMock)).toEqual({ restock: false })
  })

  it("shows no box for an invoice that took no stock", async () => {
    const fetchMock = renderConfirmation(false)

    expect(screen.queryByTestId(CHECKBOX)).not.toBeInTheDocument()
    expect(await confirmAndReadParams(fetchMock)).toBeUndefined()
  })
})
