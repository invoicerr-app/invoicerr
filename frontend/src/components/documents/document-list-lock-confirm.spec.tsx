import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"
import type { DocumentTypeDescriptor } from "@/components/documents/types"
import DocumentTypePage from "@/pages/(app)/documents/[typeId]/index"
import { jsonResponse } from "@/test/json-response"

const descriptor: DocumentTypeDescriptor = {
  id: "invoice",
  label: "Invoice",
  statuses: [
    { id: "draft", label: "Draft" },
    { id: "validated", label: "Validated" },
    { id: "sending", label: "Sending" },
  ],
  initialStatus: "draft",
  fields: [],
  actions: [
    {
      id: "save-draft",
      label: "Save draft",
      availableWhen: "always",
      transitions: [{ from: "always", to: "draft" }],
      policyRestrictedToStatuses: ["draft"],
    },
    {
      id: "validate",
      label: "Validate",
      availableWhen: ["draft"],
      transitions: [{ from: ["draft"], to: ["validated", "sending"] }],
    },
  ],
}

const draft = {
  id: "doc-1",
  typeId: "invoice",
  status: "draft",
  data: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}

function installFetchMock() {
  const responses: Record<string, unknown> = {
    "/api/documents/types/invoice": descriptor,
    "/api/documents": { items: [draft], total: 1, page: 1, pageSize: 25 },
    "/api/documents/doc-1/actions/validate/transmission-preview": {
      transmits: true,
      channelLabel: "Test channel",
    },
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input.toString(), "http://localhost")
      const body = responses[url.pathname]
      // Everything else on the screen is irrelevant to the dialog under test.
      return body ? jsonResponse(body) : jsonResponse({ message: "not mocked" }, 404)
    }),
  )
}

describe("<DocumentList> - lock confirmation on a row action", () => {
  it("announces the transmission before confirming Validate", async () => {
    installFetchMock()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <PageHeaderProvider>
          <MemoryRouter initialEntries={["/documents/invoice"]}>
            <Routes>
              <Route path="/documents/:typeId" element={<DocumentTypePage />} />
            </Routes>
          </MemoryRouter>
        </PageHeaderProvider>
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByTestId("document-row-action-validate-doc-1"))

    expect(await screen.findByTestId("document-row-lock-confirm-doc-1")).toBeInTheDocument()
    expect(await screen.findByTestId("document-action-transmission-alert")).toHaveTextContent("Test channel")
  })
})
