/**
 * The minimal `Response` the fetch-boundary specs hand back from a mocked global `fetch`: the hooks
 * under test (`@/hooks/use-fetch`, `@/hooks/use-api-query`) go through that `fetch`, so intercepting it
 * proves the request shape on the wire. `clone()` returns the same object, enough for `readApiError`.
 */
export function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    clone() {
      return this as Response
    },
  } as Response
}
