import { useEffect, useRef, useState } from "react"

import { readApiError } from "@/lib/api-error"

type UseGetResult<T> = {
  data: T | null
  loading: boolean
  error: Error | null
  mutate: () => void
}

/**
 * The backend URL for an API path: `VITE_BACKEND_URL` prepended unless `path` is already absolute.
 * The one place that rule lives, so `authenticatedFetch` (and everything built on it, `apiFetch`
 * included) prefixes exactly once and a caller passes the bare `/api/...` path. Reads
 * `import.meta.env` (build time), not `getEnvVariable`, on purpose: that is what every copy this
 * replaced read, and switching would change which value the app talks to.
 */
export function apiUrl(path: string): string {
  return path.startsWith("http") ? path : `${import.meta.env.VITE_BACKEND_URL || ""}${path}`
}

export async function authenticatedFetch(input: RequestInfo, init: RequestInit = {}): Promise<Response> {
  const fullUrl = typeof input === "string" ? apiUrl(input) : input

  // A `FormData` body (a multipart file upload — see hooks/queries/use-attachments.ts and
  // use-received-invoices.ts) must never carry an explicit "Content-Type: application/json" header:
  // the browser computes its own "multipart/form-data; boundary=..." value from the FormData instance
  // at send time, and a caller-set Content-Type here would silently override that with an outright
  // wrong one — the backend's multer/busboy parser would then see a boundary that doesn't match the
  // body it actually received and refuse the whole request. Every OTHER body shape in this app keeps
  // the default JSON header exactly as before.
  const isFormData = init.body instanceof FormData

  const res = await fetch(fullUrl, {
    ...init,
    credentials: "include",
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(init.headers || {}),
    },
  })

  if (res.status === 401) {
    if (!window.location.pathname.includes("/sign-in") && !window.location.pathname.includes("/auth")) {
      window.location.href = "/auth/sign-in"
      console.warn("Session expirée ou invalide")
    }
  }

  return res
}

export function useGet<T = any>(url: string | null): UseGetResult<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [refetchIndex, setRefetchIndex] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    if (!url) {
      setData(null)
      setLoading(false)
      return
    }

    authenticatedFetch(url, { method: "GET" })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`GET ${url} failed with status ${res.status}`)
        }
        return res.json()
      })
      .then((json) => {
        if (!cancelled) {
          setData(json)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [url, refetchIndex])

  return {
    data,
    loading,
    error,
    mutate: () => setRefetchIndex((i) => i + 1),
  }
}

/** An `Error` enriched with the failed response's own `code`/`status`, when it had a JSON body — see
 *  `createMethodHook`'s own `!res.ok` branch below. */
export interface ApiHookError extends Error {
  code?: string
  status?: number
}

export type UsePostResult<T> = {
  trigger: (body?: any) => Promise<T | null>
  data: T | null
  loading: boolean
  error: Error | null
  /** The SAME error `trigger`'s catch just set, exposed as a ref rather than only as the `error` state
   *  above. `trigger` never throws (see its own comment) — a caller wrapping it (`useMutationWithToast`)
   *  needs the actual error right after `await`ing `trigger`, but reading THIS render's `error` state
   *  in that same tick would only see the STALE pre-call value (the component hasn't re-rendered to
   *  receive the fresh one yet). The ref object itself is stable across renders, so `.current` is
   *  already up to date the instant the catch block below runs, no re-render required. */
  lastError: { current: ApiHookError | null }
}

/** A body already in a shape `fetch` accepts as-is — `JSON.stringify`-ing any of these would mangle
 *  it (a `FormData` becomes the useless string `"{}"`, since `JSON.stringify` only sees its own
 *  non-enumerable internals). `createMethodHook`'s own `trigger` only serializes what falls through
 *  this check — a plain object/array. */
function isPreSerializedBody(value: unknown): value is BodyInit {
  return (
    typeof value === "string" ||
    value instanceof FormData ||
    value instanceof Blob ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value) ||
    value instanceof URLSearchParams
  )
}

function createMethodHook(method: string) {
  // biome-ignore lint/correctness/noComponentHookFactories: called once per HTTP method at module load, so each exported hook keeps a stable identity
  return function useRequest<T = any>(url: string): UsePostResult<T> {
    const [data, setData] = useState<T | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<Error | null>(null)
    const lastError = useRef<ApiHookError | null>(null)

    const trigger = async (body?: any): Promise<T | null> => {
      setLoading(true)
      setError(null)
      lastError.current = null

      try {
        // Objects are serialized to JSON; a body already in a wire-ready shape (FormData, string,
        // Blob…) is passed through as-is instead.
        const serializedBody =
          body === undefined ? undefined : isPreSerializedBody(body) ? body : JSON.stringify(body)

        const res = await authenticatedFetch(url, { method, body: serializedBody })

        if (!res.ok) {
          // Nest exceptions (ForbiddenException, ConflictException, ...) reply with a JSON body
          // carrying `{ message, code? }` — parsed here, best-effort, so a caller can show the
          // SERVER's own specific message (e.g. `billing/write-gate.ts`'s `COMPANY_BLOCKED`) instead
          // of the generic fallback below. Mirrors `use-api-query.ts#apiFetch`'s own `ApiError`.
          const { body: responseBody, message } = await readApiError(res, method, url)
          const err: ApiHookError = new Error(message)
          if (typeof responseBody?.code === "string") err.code = responseBody.code
          err.status = res.status
          throw err
        }

        // Some endpoints reply 200 with an empty body; treat that as
        // success instead of letting res.json() throw and make the
        // mutation look like a failure (trigger resolves null on error).
        const text = await res.text()
        const json: T = text ? JSON.parse(text) : ({} as T)
        setData(json)
        return json
      } catch (err: any) {
        lastError.current = err
        setError(err)
        return null
      } finally {
        setLoading(false)
      }
    }

    return { trigger, data, loading, error, lastError }
  }
}

export const usePost = createMethodHook("POST")
export const usePut = createMethodHook("PUT")
export const usePatch = createMethodHook("PATCH")
export const useDelete = createMethodHook("DELETE")
