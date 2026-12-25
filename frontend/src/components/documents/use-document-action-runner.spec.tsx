import { act, renderHook } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { useDocumentActionRunner } from "@/components/documents/use-document-action-runner"

const mutateAsync = vi.fn()

vi.mock("@/hooks/queries", () => ({
  useRunDocumentAction: () => ({ mutateAsync, isPending: false }),
  useResolveActionParamsDefaults: () => ({ mutateAsync: vi.fn() }),
}))

describe("useDocumentActionRunner", () => {
  it("sends one request when an action is triggered twice before the first one answers", async () => {
    let answer: (result: { changed: boolean }) => void = () => {}
    mutateAsync.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const { result } = renderHook(() => useDocumentActionRunner({ typeId: "quote", getData: () => ({}) }), {
      wrapper: MemoryRouter,
    })

    await act(async () => {
      const first = result.current.executeAction("save-draft", {})
      const second = result.current.executeAction("save-draft", {})
      answer({ changed: false })
      await Promise.all([first, second])
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })
})
