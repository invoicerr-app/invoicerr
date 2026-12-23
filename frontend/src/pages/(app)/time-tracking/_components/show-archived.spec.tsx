import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PageHeaderProvider } from "@/components/page-header-provider"
import TimeTrackingPage from "@/pages/(app)/time-tracking"
import { jsonResponse } from "@/test/json-response"

const ARCHIVED = {
  id: "project-1",
  name: "Old website",
  isArchived: true,
  hourlyRate: null,
  client: { id: "client-1", name: "Acme" },
}

const ACTIVE = { ...ARCHIVED, id: "project-2", name: "New website", isArchived: false }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("time tracking page", () => {
  it("offers no time logging on an archived project", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(input.toString(), "http://localhost")
        return jsonResponse(url.pathname === "/api/projects" ? [ARCHIVED] : [])
      }),
    )
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PageHeaderProvider>
            <TimeTrackingPage />
          </PageHeaderProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole("switch", { name: "Show archived projects" }))
    fireEvent.click(await screen.findByText("Old website"))

    expect(await screen.findByTestId("time-entry-panel")).toBeInTheDocument()
    expect(screen.queryByTestId("time-entry-add-button")).not.toBeInTheDocument()
  })

  it("lists archived projects on request, so they can be restored", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(input.toString(), "http://localhost")
        if (url.pathname === "/api/projects") {
          return jsonResponse(
            url.searchParams.get("includeArchived") === "true" ? [ACTIVE, ARCHIVED] : [ACTIVE],
          )
        }
        return jsonResponse({})
      }),
    )
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PageHeaderProvider>
            <TimeTrackingPage />
          </PageHeaderProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText("New website")).toBeInTheDocument()
    expect(screen.queryByText("Old website")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch", { name: "Show archived projects" }))

    expect(await screen.findByText("Old website")).toBeInTheDocument()
    expect(screen.getAllByTestId("project-archive-toggle")).toHaveLength(2)
  })
})
