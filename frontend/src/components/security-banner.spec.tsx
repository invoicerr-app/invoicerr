import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SecurityAlert } from "@/hooks/queries/use-security-alert"
import * as queriesModule from "@/hooks/queries"

import { SecurityBanner } from "./security-banner"

vi.mock("@/hooks/use-session-user", () => ({ useSessionUser: () => ({ user: { id: "user-1" } }) }))
vi.mock("@/hooks/queries", () => ({ useSecurityAlert: vi.fn() }))

const mockedUseSecurityAlert = vi.mocked(queriesModule.useSecurityAlert)

function answer(alert: Partial<SecurityAlert> | null) {
  mockedUseSecurityAlert.mockReturnValue({
    data: {
      alert: alert && {
        severity: "medium",
        advisoryIds: ["GHSA-one"],
        advisoryUrl: "https://example.test/GHSA-one",
        fixedVersion: "26.12.0-beta.6",
        ...alert,
      },
    },
  } as ReturnType<typeof queriesModule.useSecurityAlert>)
}

describe("SecurityBanner", () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.resetAllMocks())

  it("renders nothing without an alert", () => {
    answer(null)
    const { container } = render(<SecurityBanner />)
    expect(container.innerHTML).toBe("")
  })

  it("points to the advisory when it cannot name a fixed version", () => {
    answer({ fixedVersion: null })
    render(<SecurityBanner />)
    expect(screen.getByRole("region").textContent).toContain(
      "Check the advisory details for a fixed version.",
    )
  })

  it.each(["high", "critical"] as const)("cannot be dismissed at %s severity", (severity) => {
    answer({ severity })
    localStorage.setItem("invoicerr.securityAlert.dismissed", JSON.stringify(["GHSA-one"]))
    render(<SecurityBanner />)
    expect(screen.getByRole("region")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })

  it.each(["low", "medium"] as const)("stays dismissed at %s severity until a new advisory", (severity) => {
    answer({ severity })
    const first = render(<SecurityBanner />)
    fireEvent.click(screen.getByRole("button"))
    expect(screen.queryByRole("region")).toBeNull()
    first.unmount()

    const second = render(<SecurityBanner />)
    expect(screen.queryByRole("region")).toBeNull()
    second.unmount()

    answer({ severity, advisoryIds: ["GHSA-one", "GHSA-two"] })
    render(<SecurityBanner />)
    expect(screen.getByRole("region")).toBeTruthy()
  })
})
