import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { DocumentInstance, DocumentTypeDescriptor } from "@/components/documents/types"
import { PageHeaderProvider } from "@/components/page-header-provider"

import DocumentDetailPage from "@/pages/(app)/documents/[typeId]/[id]"
import { jsonResponse } from "@/test/json-response"

/**
 * Issue #1278: in demo mode "send" is simulated. The button stays usable and the record page says,
 * as visible text named on the button, that nothing is really sent.
 */

// The real page, not a stand-in; only the demo-mode flag is pinned, because this spec is about the
// demo refusal itself.
vi.mock("@/hooks/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/queries")>()
  return { ...actual, useDemoMode: () => ({ demoMode: true, demo: null, isLoading: false }) }
})

const descriptor: DocumentTypeDescriptor = {
  id: "invoice",
  label: "Invoice",
  statuses: [
    { id: "draft", label: "Draft" },
    { id: "sent", label: "Sent" },
  ],
  initialStatus: "draft",
  numbering: { onEnterStatus: "sent" },
  fields: [{ key: "issueDate", kind: "date", label: "Date", required: true }],
  actions: [
    {
      id: "send",
      label: "Send",
      availableWhen: ["draft"],
      transitions: [{ from: ["draft"], to: "sent" }],
    },
  ],
}

const instance: DocumentInstance = {
  id: "inv-demo",
  typeId: "invoice",
  status: "draft",
  data: { issueDate: "2026-11-03T00:00:00.000Z" },
  createdAt: "2026-11-03T00:00:00.000Z",
  updatedAt: "2026-11-03T00:00:00.000Z",
  displayNumber: null,
  lastActionError: null,
}

function installFetchMock() {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const raw = typeof input === "string" ? input : input.toString()
    const url = new URL(raw, "http://localhost")
    const handlers: Record<string, unknown> = {
      "/api/documents/types/invoice": descriptor,
      "/api/documents/available-types": { types: [{ id: "invoice", label: "Invoice" }] },
      "/api/documents/inv-demo": instance,
      "/api/documents/inv-demo/authority-events": [],
      "/api/documents/inv-demo/archives": [],
    }
    // Every other GET is a side panel this spec does not exercise: an empty collection is the
    // honest answer, and it keeps an unrelated endpoint from failing the whole page.
    return jsonResponse(handlers[url.pathname] ?? [])
  })
  vi.stubGlobal("fetch", fn)
}

function renderDetailPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <PageHeaderProvider>
        <MemoryRouter initialEntries={["/documents/invoice/inv-demo"]}>
          <Routes>
            <Route path="/documents/:typeId/:id" element={<DocumentDetailPage />} />
          </Routes>
        </MemoryRouter>
      </PageHeaderProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("Demo mode - the record page says a send is simulated", () => {
  it("keeps the send button usable and prints that nothing is really sent", async () => {
    installFetchMock()
    renderDetailPage()

    await screen.findByTestId("document-detail-page")
    const button = await screen.findByTestId("document-action-send")

    await waitFor(() => expect(button).toHaveAccessibleDescription("Demo: nothing is really sent."))
    expect(button).toBeEnabled()
    expect(screen.getByTestId("document-demo-note-send")).toBeVisible()
  })
})
