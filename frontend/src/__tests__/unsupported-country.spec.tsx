import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"
import DocumentsIndexPage from "@/pages/(app)/documents/index"
import NewDocumentPage from "@/pages/(app)/documents/[typeId]/new"

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } as Response
}

describe("a company whose country is not supported", () => {
  it("is sent from the new document page to a message written for a user", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/api/documents/available-types")) {
          return ok({ types: [], code: "COUNTRY_NOT_SUPPORTED", reason: "raw server reason" })
        }
        throw new TypeError("Failed to fetch")
      }),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PageHeaderProvider>
          <MemoryRouter initialEntries={["/documents/quote/new"]}>
            <Routes>
              <Route path="/documents" element={<DocumentsIndexPage />} />
              <Route path="/documents/:typeId/new" element={<NewDocumentPage />} />
            </Routes>
          </MemoryRouter>
        </PageHeaderProvider>
      </QueryClientProvider>,
    )

    expect(
      await screen.findByText(
        "Invoicerr does not support your company's country yet, so no document can be created.",
      ),
    ).toBeTruthy()
    expect(screen.queryByText("raw server reason")).toBeNull()
  })
})
