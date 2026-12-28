import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import { jsonResponse } from "@/test/json-response"
import SignupPage from "./sign-up"

vi.mock("@/lib/auth", () => ({
  authClient: { signUp: { email: vi.fn() }, signIn: { social: vi.fn() } },
}))

// Leading underscore keeps generouted from registering this file as a route.
function renderSignUp(canRegister: { allowed: boolean; requiresCode: boolean }, url = "/auth/sign-up") {
  const handlers: Record<string, unknown> = {
    "/api/health": { status: "ok" },
    "/api/legal/documents": { saasMode: false, demoMode: false, demo: null, documents: [] },
    "/api/invitations/can-register": canRegister,
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(input.toString(), "http://localhost")
      if (!(pathname in handlers)) throw new Error(`Unmocked fetch in test: ${pathname}`)
      return jsonResponse(handlers[pathname])
    }),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <SignupPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("<SignupPage> when no account can be created", () => {
  const closed = { allowed: false, requiresCode: false }

  it("says sign-up is closed and sends the visitor to sign-in", async () => {
    renderSignUp(closed)

    expect(await screen.findByTestId("auth-signup-closed")).toBeInTheDocument()
    expect(screen.getByTestId("auth-signin-link")).toHaveAttribute("href", "/auth/sign-in")
    expect(screen.queryByTestId("auth-submit-btn")).not.toBeInTheDocument()
  })

  it("offers no invitation code field, even with a code in the URL", async () => {
    renderSignUp(closed, "/auth/sign-up?code=ABCD1234")

    expect(await screen.findByTestId("auth-signup-closed")).toBeInTheDocument()
    expect(screen.queryByTestId("auth-invitation-code-input")).not.toBeInTheDocument()
    expect(screen.queryByTestId("auth-invitation-toggle")).not.toBeInTheDocument()
  })
})

describe("<SignupPage> on an invitation-only instance", () => {
  it("keeps the form and requires the code", async () => {
    renderSignUp({ allowed: false, requiresCode: true })

    expect(await screen.findByTestId("auth-signup-closed-banner")).toBeInTheDocument()
    expect(screen.getByTestId("auth-invitation-code-input")).toBeRequired()
    expect(screen.queryByTestId("auth-signup-closed")).not.toBeInTheDocument()
  })
})
