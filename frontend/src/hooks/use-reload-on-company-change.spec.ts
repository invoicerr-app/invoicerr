import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useCompanies } from "@/hooks/queries"

import { useReloadOnCompanyChange } from "./use-reload-on-company-change"

vi.mock("@/hooks/queries", () => ({ useCompanies: vi.fn() }))

const ORIGINAL_LOCATION = window.location
const reload = vi.fn()

function showing(activeCompanyId: string) {
  vi.mocked(useCompanies).mockReturnValue({ activeCompanyId } as ReturnType<typeof useCompanies>)
}

function activeOnServer(session: { activeCompanyId: string } | null) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(session), { status: 200 }))
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

async function pageShow(persisted: boolean) {
  await act(async () => {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }))
  })
}

describe("useReloadOnCompanyChange", () => {
  beforeEach(() => {
    showing("company-a")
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

  it("asks nothing on a first load", async () => {
    const fetchMock = activeOnServer({ activeCompanyId: "company-b" })
    renderHook(() => useReloadOnCompanyChange())
    await pageShow(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
