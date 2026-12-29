import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useSse } from "./use-sse"

/** jsdom has no native `EventSource`: this fake is the minimum surface `useSse` actually touches
 *  (constructor, `.close()`, the three `on*` handler slots), plus a way for a test to fire an event
 *  on a specific instance and see how many instances the hook has created so far. */
class FakeEventSource {
  static instances: FakeEventSource[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  closed = false

  constructor(public url: string) {
    FakeEventSource.instances.push(this)
  }

  close() {
    this.closed = true
  }
}

function mockEventSource() {
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  return FakeEventSource
}

describe("useSse: reconnection after a network error", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("does not die permanently on the first error: reopens after the base backoff delay", () => {
    mockEventSource()
    renderHook(() => useSse("/api/documents/events"))
    expect(FakeEventSource.instances).toHaveLength(1)

    act(() => {
      FakeEventSource.instances[0].onerror?.(new Event("error"))
    })
    // The dead connection is closed immediately (disabling the browser's OWN auto-reconnect)...
    expect(FakeEventSource.instances[0].closed).toBe(true)
    // ...but nothing reopens until the backoff delay actually elapses.
    expect(FakeEventSource.instances).toHaveLength(1)

    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(FakeEventSource.instances).toHaveLength(2)
  })

  it("doubles the delay on consecutive failures, and resets it after a successful open", () => {
    mockEventSource()
    renderHook(() => useSse("/api/documents/events"))

    act(() => {
      FakeEventSource.instances[0].onerror?.(new Event("error"))
    })
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(FakeEventSource.instances).toHaveLength(2)

    // Second CONSECUTIVE failure, with no successful open in between: the delay doubled to 2s, so
    // waiting only the base 1s is not enough yet.
    act(() => {
      FakeEventSource.instances[1].onerror?.(new Event("error"))
    })
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(FakeEventSource.instances).toHaveLength(2)
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(FakeEventSource.instances).toHaveLength(3)

    // This one opens successfully before failing again: the backoff resets, so the NEXT failure
    // only waits the base delay, not a further-doubled one.
    act(() => {
      FakeEventSource.instances[2].onopen?.()
      FakeEventSource.instances[2].onerror?.(new Event("error"))
    })
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(FakeEventSource.instances).toHaveLength(4)
  })

  it("close() cancels any reconnect already scheduled", () => {
    mockEventSource()
    const { result } = renderHook(() => useSse("/api/documents/events"))

    act(() => {
      FakeEventSource.instances[0].onerror?.(new Event("error"))
    })
    act(() => {
      result.current.close()
    })
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it("carries the last message's event id into the reconnect URL, when the server sent one", () => {
    mockEventSource()
    renderHook(() => useSse("/api/documents/events"))

    act(() => {
      FakeEventSource.instances[0].onmessage?.(new MessageEvent("message", { data: "{}", lastEventId: "42" }))
      FakeEventSource.instances[0].onerror?.(new Event("error"))
    })
    act(() => {
      vi.advanceTimersByTime(1_000)
    })

    expect(FakeEventSource.instances[1].url).toContain("lastEventId=42")
  })
})

function pageTransition(type: "pagehide" | "pageshow", persisted: boolean) {
  window.dispatchEvent(Object.assign(new Event(type), { persisted }))
}

const openStreams = () => FakeEventSource.instances.filter((source) => !source.closed)

describe("useSse: back/forward cache", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockEventSource()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("closes the stream on pagehide and cancels a pending reconnect", () => {
    renderHook(() => useSse("/api/documents/events"))
    act(() => {
      FakeEventSource.instances[0].onerror?.(new Event("error"))
      pageTransition("pagehide", true)
      vi.advanceTimersByTime(60_000)
    })
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(openStreams()).toHaveLength(0)
  })

  it("schedules nothing for an error raised while suspended", () => {
    renderHook(() => useSse("/api/documents/events"))
    act(() => {
      pageTransition("pagehide", true)
      FakeEventSource.instances[0].onerror?.(new Event("error"))
      vi.advanceTimersByTime(60_000)
    })
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it("comes back with exactly one stream, and counts the resume once it is open", () => {
    const { result } = renderHook(() => useSse("/api/documents/events"))
    act(() => {
      FakeEventSource.instances[0].onerror?.(new Event("error"))
      pageTransition("pagehide", true)
      pageTransition("pageshow", true)
      vi.advanceTimersByTime(60_000)
    })
    expect(openStreams()).toHaveLength(1)
    expect(result.current.resumeCount).toBe(0)

    act(() => {
      FakeEventSource.instances[1].onopen?.()
    })
    expect(result.current.resumeCount).toBe(1)
  })

  it("keeps the data and no loading state while resuming", () => {
    const { result } = renderHook(() => useSse("/api/logs"))
    act(() => {
      FakeEventSource.instances[0].onmessage?.(new MessageEvent("message", { data: '["a"]' }))
      pageTransition("pagehide", true)
      pageTransition("pageshow", true)
    })
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toEqual(["a"])
  })

  it("does not reopen a stream stopped by close()", () => {
    const { result } = renderHook(() => useSse("/api/documents/events"))
    act(() => {
      result.current.close()
      pageTransition("pagehide", true)
      pageTransition("pageshow", true)
    })
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it("ignores the pageshow of a first load", () => {
    renderHook(() => useSse("/api/documents/events"))
    act(() => {
      pageTransition("pageshow", false)
    })
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(openStreams()).toHaveLength(1)
  })

  it("leaves no listener behind when the url changes", () => {
    const { rerender } = renderHook(({ url }) => useSse(url), { initialProps: { url: "/api/first" } })
    rerender({ url: "/api/second" })
    act(() => {
      pageTransition("pagehide", true)
      pageTransition("pageshow", true)
    })
    expect(FakeEventSource.instances.filter((source) => source.url.includes("/api/first"))).toHaveLength(1)
    expect(openStreams()).toHaveLength(1)
  })

  it("stops listening once unmounted", () => {
    const { unmount } = renderHook(() => useSse("/api/documents/events"))
    unmount()
    act(() => {
      pageTransition("pageshow", true)
    })
    expect(FakeEventSource.instances).toHaveLength(1)
  })
})
