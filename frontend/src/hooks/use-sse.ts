import { useCallback, useEffect, useRef, useState } from "react"

import { apiUrl } from "./use-fetch"

export interface useSseResult<T = any> {
  data: T | null
  loading: boolean
  error: Error | null
  /** Bumped each time the stream is open again after a back/forward cache restore. */
  resumeCount: number
  close: () => void
}

/** Bounded exponential backoff for `useSse`'s own reconnect below: doubling from 1s up to a 30s
 *  cap, rather than retrying instantly, so a backend that is down for a real reason (a deploy, an
 *  actual outage) isn't hammered by every open tab. */
const SSE_RECONNECT_BASE_MS = 1_000
const SSE_RECONNECT_MAX_MS = 30_000

export function useSse<T = any>(url: string): useSseResult<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [resumeCount, setResumeCount] = useState(0)
  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Set by `close()` below (or by this effect's own cleanup): checked before every reconnect
  // ATTEMPT, not just once, so an already-scheduled `setTimeout(connect, delay)` from a connection
  // that failed right before something else stopped the stream can never resurrect it.
  const stoppedRef = useRef(false)

  const disconnect = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current)
      reconnectTimeoutRef.current = null
    }
    eventSourceRef.current?.close()
    eventSourceRef.current = null
  }, [])

  useEffect(() => {
    stoppedRef.current = false
    // Scoped to THIS effect run (one per distinct `url`), not a ref: a fresh URL is a logically
    // different stream, so it starts its own backoff and has no event id of its own yet.
    let reconnectDelay = SSE_RECONNECT_BASE_MS
    let lastEventId: string | undefined
    // A page kept in the back/forward cache keeps its connections, and HTTP/1.1 allows six per origin.
    let suspended = false
    let resuming = false

    function connect() {
      if (stoppedRef.current || suspended) return

      const fullUrl = apiUrl(url)
      // A manually re-created EventSource: unlike the browser's OWN internal auto-reconnect, which
      // this hook deliberately bypasses below: starts with no `Last-Event-ID` request header of its
      // own: a plain EventSource accepts no custom headers at all, so a query param is the only
      // channel left to carry it. A no-op against every stream in this codebase today (each one emits
      // pure "go re-fetch" nudges with no `id:` field: see documents.controller.ts's own
      // `MessageEvent`), but future-proofs the first one that starts sending an id and wants a
      // reconnecting client to resume from it instead of silently skipping whatever it missed.
      const connectUrl = lastEventId
        ? `${fullUrl}${fullUrl.includes("?") ? "&" : "?"}lastEventId=${encodeURIComponent(lastEventId)}`
        : fullUrl

      const es = new EventSource(connectUrl, { withCredentials: true })

      eventSourceRef.current = es
      // A resumed stream keeps what is on screen: no loading state on the way back.
      if (!resuming) setLoading(true)
      setError(null)

      es.onopen = () => {
        // A connection actually succeeded: forget any backoff built up by earlier failures, so the
        // NEXT drop starts fast again instead of inheriting a delay stretched out by an unrelated,
        // already-resolved outage.
        reconnectDelay = SSE_RECONNECT_BASE_MS
        if (resuming) {
          resuming = false
          setResumeCount((count) => count + 1)
        }
      }

      es.onmessage = (event) => {
        setLoading(false)
        if (event.lastEventId) lastEventId = event.lastEventId
        try {
          const parsed = JSON.parse(event.data)
          setData(parsed)
        } catch {
          setData(event.data as T)
        }
      }

      es.onerror = (err) => {
        console.error("SSE Error", err)
        setError(new Error("SSE connection error"))
        setLoading(false)
        // Closing here is what disables the BROWSER's own native auto-reconnect: reopening it
        // ourselves, after the bounded delay above, is the entire point: a restarted backend, a 2s
        // Wi-Fi drop, or a corporate proxy that kills long-lived connections used to leave this
        // stream permanently dead for the rest of the session, with no code path ever recovering it.
        // `useDocumentEventsSse`'s own header explicitly (and, before this fix, wrongly) relied on
        // "the browser's own auto-reconnect" for exactly this.
        es.close()
        if (stoppedRef.current || suspended) return
        const delay = reconnectDelay
        reconnectDelay = Math.min(delay * 2, SSE_RECONNECT_MAX_MS)
        reconnectTimeoutRef.current = setTimeout(connect, delay)
      }
    }

    function suspend() {
      suspended = true
      disconnect()
    }

    function resume(event: PageTransitionEvent) {
      if (!event.persisted || stoppedRef.current) return
      disconnect()
      suspended = false
      resuming = true
      reconnectDelay = SSE_RECONNECT_BASE_MS
      connect()
    }

    window.addEventListener("pagehide", suspend)
    window.addEventListener("pageshow", resume)
    connect()

    return () => {
      stoppedRef.current = true
      window.removeEventListener("pagehide", suspend)
      window.removeEventListener("pageshow", resume)
      disconnect()
    }
  }, [url, disconnect])

  const close = () => {
    stoppedRef.current = true
    disconnect()
  }

  return { data, loading, error, resumeCount, close }
}
