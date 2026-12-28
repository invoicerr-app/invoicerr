import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"

import WebhooksSettings from "./webhooks.settings"

const URL_VALUE = "https://example.com/hook"
const WEBHOOK = { id: "wh-1", url: URL_VALUE, type: "GENERIC", events: [] as string[] }
const SUBSCRIBED = { id: "wh-2", url: URL_VALUE, type: "SLACK", events: ["INVOICE_CREATED"] }

const OPTIONS = { types: ["GENERIC", "SLACK"], events: ["INVOICE_CREATED"] }

// cmdk scrolls the highlighted option into view; jsdom implements no scrolling.
Element.prototype.scrollIntoView = () => undefined

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 })
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input).includes("/options")) return ok(OPTIONS)
  if (init?.method === "GET") return ok([WEBHOOK, SUBSCRIBED])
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
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PageHeaderProvider>
            <WebhooksSettings />
          </PageHeaderProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  })

  it("asks for a URL and an event instead of sending nothing", async () => {
    await screen.findByTestId("webhook-row-wh-1")
    fireEvent.click(screen.getByTestId("webhook-create-submit"))

    expect(await screen.findByText("Enter the URL to call.")).toBeInTheDocument()
    expect(screen.getByText("Select at least one event.")).toBeInTheDocument()
    const picker = screen.getByTestId("webhook-events-select")
    expect(picker).toHaveAccessibleDescription(/Select at least one event\./)
    expect(picker).toHaveAccessibleDescription(/Multi-select dropdown/)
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

  async function editAndSave(url: string) {
    fireEvent.click(await screen.findByTestId("webhook-edit-wh-2"))
    fireEvent.change(screen.getByTestId("webhook-edit-url-input"), { target: { value: url } })
    fireEvent.click(screen.getByTestId("webhook-edit-submit"))
  }

  it("saves the URL, type and events from the edit dialog", async () => {
    await editAndSave("https://example.com/new")

    await waitFor(() => expect(screen.queryByTestId("webhook-edit-dialog")).not.toBeInTheDocument())
    const [[input, init]] = sent("PATCH")
    expect(String(input)).toContain("/api/webhooks/wh-2")
    expect(JSON.parse(String(init?.body))).toEqual({
      url: "https://example.com/new",
      type: "SLACK",
      events: ["INVOICE_CREATED"],
    })
  })

  it("says why the server refused the URL, and keeps the dialog open", async () => {
    const toastError = vi.spyOn(toast, "error")
    await screen.findByTestId("webhook-edit-wh-2")
    fetchMock.mockImplementationOnce(
      async () => new Response(JSON.stringify({ code: "WEBHOOK_URL_REFUSED" }), { status: 400 }),
    )
    await editAndSave("http://10.0.0.5/hook")

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "This URL is not allowed: it must be a public http or https address.",
      ),
    )
    expect(screen.getByTestId("webhook-edit-dialog")).toBeInTheDocument()
  })

  it("empties the events picker once the webhook is created", async () => {
    await screen.findByTestId("webhook-row-wh-1")
    fireEvent.change(screen.getByTestId("webhook-url-input"), { target: { value: URL_VALUE } })
    const picker = screen.getByTestId("webhook-events-select")
    fireEvent.click(picker)
    fireEvent.click(await screen.findByRole("option", { name: /INVOICE_CREATED/ }))
    expect(picker).toHaveAccessibleName(/1 of 1 options selected/)

    fireEvent.click(screen.getByTestId("webhook-create-submit"))

    await waitFor(() => expect(picker).toHaveAccessibleName(/0 of 1 options selected/))
    expect(sent("POST")).toHaveLength(1)
  })
})
