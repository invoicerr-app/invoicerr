import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import { jsonResponse } from "@/test/json-response"
import NewCompanyChannelPrompt from "./new-company-channel-prompt"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("NewCompanyChannelPrompt", () => {
  it("reads the channels only once the new company is the active one", async () => {
    const calls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(input.toString(), "http://localhost")
        calls.push(pathname)
        if (pathname === "/api/company/channels") {
          return jsonResponse({ configured: [], suggested: [{ providerId: "pdp" }] })
        }
        return jsonResponse({ success: true })
      }),
    )
    render(
      <MemoryRouter>
        <NewCompanyChannelPrompt companyId="company-2" />
      </MemoryRouter>,
    )

    expect(await screen.findByTestId("channel-connect-prompt")).toBeInTheDocument()
    expect(calls[0]).toBe("/api/companies/switch")
  })
})
