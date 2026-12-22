import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import TimeTrackingPage from "@/pages/(app)/time-tracking"
import { jsonResponse } from "@/test/json-response"

const ARCHIVED = {
  id: "project-1",
  name: "Old website",
  isArchived: true,
  hourlyRate: null,
  client: { id: "client-1", name: "Acme" },
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("time tracking page", () => {
  it("lists archived projects on request, so they can be restored", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(input.toString(), "http://localhost")
        if (url.pathname === "/api/projects") {
          return jsonResponse(url.searchParams.get("includeArchived") === "true" ? [ARCHIVED] : [])
        }
        return jsonResponse({})
      }),
    )
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <TimeTrackingPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole("switch", { name: "Show archived projects" }))

    expect(await screen.findByText("Old website")).toBeInTheDocument()
    expect(screen.getByTestId("project-archive-toggle")).toBeInTheDocument()
  })
})
