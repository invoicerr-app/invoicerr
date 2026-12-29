import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useCompanies } from "@/hooks/queries"
import { useSessionUser } from "@/hooks/use-session-user"

import { useReloadOnCompanyChange } from "./use-reload-on-company-change"

vi.mock("@/hooks/queries", () => ({ useCompanies: vi.fn() }))
vi.mock("@/hooks/use-session-user", () => ({ useSessionUser: vi.fn() }))

const ORIGINAL_LOCATION = window.location
const reload = vi.fn()

function showing(activeCompanyId: string | null) {
  vi.mocked(useCompanies).mockReturnValue({ activeCompanyId } as ReturnType<typeof useCompanies>)
}

function signedInAs(id: string) {
  vi.mocked(useSessionUser).mockReturnValue({ user: { id } } as ReturnType<typeof useSessionUser>)
}

function answering(response: () => Promise<Response>) {
  const fetchMock = vi.fn(response)
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

function activeOnServer(session: { activeCompanyId: string; userId?: string } | null) {
  const body = session && {
    activeCompanyId: session.activeCompanyId,
    user: { id: session.userId ?? "user-x" },
  }
  return answering(async () => new Response(JSON.stringify(body), { status: 200 }))
}

async function pageShow(persisted: boolean) {
  await act(async () => {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }))
  })
}

describe("useReloadOnCompanyChange", () => {
  beforeEach(() => {
    showing("company-a")
    signedInAs("user-x")
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/settings/company", reload },
    })
  })

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: ORIGINAL_LOCATION })
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it("reloads a restored page when another company is active", async () => {
    activeOnServer({ activeCompanyId: "company-b" })
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("keeps a restored page when the company is unchanged", async () => {
    const fetchMock = activeOnServer({ activeCompanyId: "company-a" })
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(true)
    expect(fetchMock).toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("compares with the company first shown, not with a session refreshed since", async () => {
    activeOnServer({ activeCompanyId: "company-b" })
    const { rerender } = renderHook(() => useReloadOnCompanyChange())
    showing("company-b")
    rerender()
    await pageShow(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("reloads when another user is active in the same company", async () => {
    activeOnServer({ activeCompanyId: "company-a", userId: "user-y" })
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("reloads a page left before it had a company", async () => {
    showing(null)
    activeOnServer({ activeCompanyId: "company-a" })
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("reloads once the session is gone", async () => {
    activeOnServer(null)
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("keeps the restored page on a server error", async () => {
    const fetchMock = answering(async () => new Response("{}", { status: 500 }))
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(true)
    expect(fetchMock).toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("keeps the restored page when the request fails", async () => {
    const fetchMock = answering(async () => {
      throw new TypeError("Failed to fetch")
    })
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(true)
    expect(fetchMock).toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("asks nothing on a first load", async () => {
    const fetchMock = activeOnServer({ activeCompanyId: "company-b" })
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
