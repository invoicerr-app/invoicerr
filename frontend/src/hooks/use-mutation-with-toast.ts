import { toast } from "sonner"

import type { UsePostResult } from "@/hooks/use-fetch"
import { COMPANY_BLOCKED_CODE } from "@/lib/api-error-codes"

/**
 * Wraps a `usePost`/`usePut`/`usePatch`/`useDelete` result so that failed
 * mutations surface a toast instead of being silently swallowed.
 *
 * The underlying `trigger` never rejects: it catches HTTP/network errors
 * internally and resolves with `null`. This wrapper therefore treats BOTH a
 * rejected promise and a `null` resolution as failure, shows `errorMessage`
 * as a toast, and resolves with `null` so callers only run their success
 * path on a non-null result:
 *
 *     const { trigger, loading } = useMutationWithToast(
 *         usePost("/api/things"),
 *         t("things.upsert.messages.saveError", "Failed to save"),
 *     )
 *     const created = await trigger(body)
 *     if (!created) return // error already toasted
 */
export function useMutationWithToast<T>(
  mutation: UsePostResult<T>,
  errorMessage: string,
): UsePostResult<T> {
  const trigger = async (body?: any): Promise<T | null> => {
    let result: T | null = null
    try {
      result = await mutation.trigger(body)
    } catch {
      // `trigger` never rejects today; kept so a future rejection still ends in the toast below.
      result = null
    }
    if (result === null) {
      // A company-blocked refusal gets the SERVER's own specific message (write-gate.ts) instead of
      // this call site's generic `errorMessage` — every other failure keeps the generic one, exactly
      // as before this field existed.
      const lastError = mutation.lastError.current
      toast.error(lastError?.code === COMPANY_BLOCKED_CODE ? lastError.message : errorMessage)
    }
    return result
  }

  return { ...mutation, trigger }
}
