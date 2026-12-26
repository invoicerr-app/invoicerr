import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"

import WebhooksSettings from "./webhooks.settings"

const URL_VALUE = "https://example.com/hook"
const WEBHOOK = { id: "wh-1", url: URL_VALUE, type: "GENERIC", events: [] as string[] }

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 })
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input).includes("/options")) return ok({ types: ["GENERIC"], events: ["INVOICE_CREATED"] })
  if (init?.method === "GET") return ok([WEBHOOK])
  return ok({ success: true, data: {} })
})

function sent(method: string) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === method)
}

describe("<WebhooksSettings>", () => {
  beforeEach(() => {
    fetchMock.mockClear()
    vi.stubGlobal("fetch", fetchMock)
    render(
      <MemoryRouter>
        <PageHeaderProvider>
          <WebhooksSettings />
        </PageHeaderProvider>
      </MemoryRouter>,
    )
  })

  it("asks for a URL and an event instead of sending nothing", async () => {
    await screen.findByTestId("webhook-row-wh-1")
    fireEvent.click(screen.getByTestId("webhook-create-submit"))

    expect(await screen.findByText("Enter the URL to call.")).toBeInTheDocument()
    expect(screen.getByText("Select at least one event.")).toBeInTheDocument()
    expect(sent("POST")).toHaveLength(0)
  })

  it("says that a webhook with no event is never called, and will not save it as is", async () => {
    expect(await screen.findByText("No event: this webhook is never called.")).toBeInTheDocument()

    fireEvent.click(screen.getByTestId("webhook-edit-wh-1"))
    expect(screen.getByTestId("webhook-edit-url-input")).toHaveValue(URL_VALUE)
    fireEvent.click(screen.getByTestId("webhook-edit-submit"))

    await waitFor(() => expect(screen.getByText("Select at least one event.")).toBeInTheDocument())
    expect(sent("PATCH")).toHaveLength(0)
  })
})
