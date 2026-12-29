import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { authenticatedFetch, usePost } from "./use-fetch"

function mockFetchOnce() {
  // Typed with both params (even though the mock body ignores them) so `.mock.calls[0]` below comes
  // back as a real 2-tuple `[input, init]`, not the `[]` vitest would otherwise infer from a
  // zero-argument implementation.
  const fn = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }),
  )
  vi.stubGlobal("fetch", fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("authenticatedFetch — Content-Type", () => {
  it("never forces application/json onto a FormData body — the browser computes its own multipart boundary", async () => {
    const fetchMock = mockFetchOnce()
    const form = new FormData()
    form.append("file", new Blob(["content"]), "file.txt")

    await authenticatedFetch("/api/documents/attachments/upload", { method: "POST", body: form })

    const [, init] = fetchMock.mock.calls[0]
    const headers = init?.headers as Record<string, string>
    expect(headers["Content-Type"]).toBeUndefined()
  })

  it("still defaults every OTHER body to application/json, unchanged", async () => {
    const fetchMock = mockFetchOnce()

    await authenticatedFetch("/api/things", { method: "POST", body: JSON.stringify({ a: 1 }) })

    const [, init] = fetchMock.mock.calls[0]
    const headers = init?.headers as Record<string, string>
    expect(headers["Content-Type"]).toBe("application/json")
  })
})

describe("createMethodHook (usePost) - request body", () => {
  it("passes a FormData body through untouched, never JSON.stringify-ing it into '{}'", async () => {
    const fetchMock = mockFetchOnce()
    const { result } = renderHook(() => usePost("/api/uploads"))

    const form = new FormData()
    form.append("file", new Blob(["content"]), "file.txt")

    await act(async () => {
      await result.current.trigger(form)
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.body).toBe(form)
  })

  it("still JSON-serializes a plain object body passed to trigger", async () => {
    const fetchMock = mockFetchOnce()
    const { result } = renderHook(() => usePost("/api/things"))

    await act(async () => {
      await result.current.trigger({ fallback: true })
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.body).toBe(JSON.stringify({ fallback: true }))
  })
})
