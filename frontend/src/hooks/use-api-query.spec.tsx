import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useApiMutation } from "./use-api-query"
import { authenticatedFetch } from "./use-fetch"

/**
 * `invalidateKeys` in both of its forms. The dialogs built on the share-link, portal-access and
 * client payment-method hooks mock those hooks wholesale, so this is the one place proving that a
 * key computed from the mutation's own variables is actually invalidated, and only on success.
 */
vi.mock("./use-fetch", () => ({ authenticatedFetch: vi.fn() }))

const mockedFetch = vi.mocked(authenticatedFetch)

type Variables = { clientId: string }
type InvalidateKeys = (readonly unknown[])[] | ((variables: Variables) => (readonly unknown[])[])

function buildWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }
}

function renderMutation(invalidateKeys: InvalidateKeys) {
  const queryClient = new QueryClient()
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
  const { result } = renderHook(
    () => useApiMutation<Variables>("PATCH", (vars) => `/api/clients/${vars.clientId}`, { invalidateKeys }),
    { wrapper: buildWrapper(queryClient) },
  )
  return { result, invalidateSpy }
}

describe("useApiMutation invalidateKeys", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    { form: "a fixed list", invalidateKeys: [["clients", "client-1", "portal-access"]] },
    {
      form: "a function of the variables",
      invalidateKeys: (vars: Variables) => [["clients", vars.clientId, "portal-access"]],
    },
  ])("invalidates the keys given as $form once the mutation succeeds", async ({ invalidateKeys }) => {
    mockedFetch.mockResolvedValue(new Response("{}", { status: 200 }))
    const { result, invalidateSpy } = renderMutation(invalidateKeys)

    await act(() => result.current.mutateAsync({ clientId: "client-1" }))

    expect(invalidateSpy).toHaveBeenCalledExactlyOnceWith({
      queryKey: ["clients", "client-1", "portal-access"],
    })
  })

  it("resolves the function form from each call's own variables", async () => {
    mockedFetch.mockImplementation(async () => new Response("{}", { status: 200 }))
    const { result, invalidateSpy } = renderMutation((vars) => [["clients", vars.clientId, "portal-access"]])

    await act(() => result.current.mutateAsync({ clientId: "client-1" }))
    await act(() => result.current.mutateAsync({ clientId: "client-2" }))

    expect(invalidateSpy.mock.calls).toEqual([
      [{ queryKey: ["clients", "client-1", "portal-access"] }],
      [{ queryKey: ["clients", "client-2", "portal-access"] }],
    ])
  })

  it("invalidates nothing when the request fails", async () => {
    mockedFetch.mockResolvedValue(new Response(JSON.stringify({ message: "Nope" }), { status: 409 }))
    const invalidateKeys = vi.fn((vars: Variables) => [["clients", vars.clientId, "portal-access"]])
    const { result, invalidateSpy } = renderMutation(invalidateKeys)

    await act(() => expect(result.current.mutateAsync({ clientId: "client-1" })).rejects.toThrow("Nope"))

    expect(invalidateKeys).not.toHaveBeenCalled()
    expect(invalidateSpy).not.toHaveBeenCalled()
  })
})
