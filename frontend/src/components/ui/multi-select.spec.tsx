import { act, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { MultiSelect, type MultiSelectRef } from "./multi-select"

const OPTIONS = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
]

// A selection made through the ref announces it without opening the popover, so the announcement
// timer is the only one pending.
function renderAndSelect() {
  const ref = createRef<MultiSelectRef>()
  const view = render(<MultiSelect ref={ref} options={OPTIONS} onValueChange={() => undefined} />)
  act(() => ref.current?.setSelectedValues(["a"]))
  expect(screen.getByRole("status")).toHaveTextContent("Alpha selected.")
  return view
}

describe("<MultiSelect> announcements", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("clears the announcement after 100 ms", () => {
    renderAndSelect()

    act(() => vi.advanceTimersByTime(100))

    expect(screen.getByRole("status")).toBeEmptyDOMElement()
  })

  it("leaves no timer behind when unmounted before that", () => {
    const { unmount } = renderAndSelect()
    expect(vi.getTimerCount()).toBe(1)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
