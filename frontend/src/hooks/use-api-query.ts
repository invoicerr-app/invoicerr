import {
  type UseMutationOptions,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { readApiError } from "@/lib/api-error"

import { authenticatedFetch } from "./use-fetch"

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The parsed JSON error body, when the response had one (e.g. `{ message, errors }` from a
     *  Nest exception) — lets a caller show more than the top-line message when it needs to. */
    public body?: unknown,
  ) {
    super(message)
  }
}

/** The machine-readable `code` a coded backend refusal carries in its JSON body, if any. */
export function apiErrorCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined
  return (error.body as { code?: string } | undefined)?.code
}

/** The `params` a coded backend refusal carries to fill in its translated message, if any. */
export function apiErrorParams<T>(error: unknown): T | undefined {
  if (!(error instanceof ApiError)) return undefined
  return (error.body as { params?: T } | undefined)?.params
}

/** The backend's own message for an API refusal, or `fallback` for anything else (network failure,
 *  thrown bug). Keep the `t("…")` literal at the call site so the i18n check still sees the key. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback
}

/** Exported so a hook that needs to fan out to SEVERAL queries at once (e.g. a multi-target
 *  'reference' field searching across every entity it allows — see useMultiEntityReferenceSearch)
 *  can build each one with `useQueries` instead of duplicating this fetch/error-shape logic. */
export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await authenticatedFetch(url, init)
  if (!res.ok) {
    // Nest exceptions (NotFoundException, ConflictException, NotImplementedException, ...) reply
    // with a JSON body carrying a human-readable `message` — surfacing it is what turns "an action
    // is blocked" from a fact only the server log knows into something the caller can show.
    const { body, message } = await readApiError(res, init?.method || "GET", url)
    throw new ApiError(res.status, message, body)
  }
  if (res.status === 204) {
    return undefined as T
  }
  // A handler returning `null` replies 200 with an empty body, which `res.json()` cannot parse.
  const text = await res.text()
  return (text === "" ? null : JSON.parse(text)) as T
}

export function useApiQuery<T>(
  key: readonly unknown[],
  url: string,
  options?: Omit<UseQueryOptions<T>, "queryKey" | "queryFn">,
) {
  return useQuery<T>({
    queryKey: key,
    queryFn: () => apiFetch<T>(url),
    ...options,
  })
}

interface UseApiMutationOptions<TVariables, TData> extends UseMutationOptions<TData, ApiError, TVariables> {
  /** Query keys invalidated once the mutation succeeds. A function of the mutation's own variables
   *  for a key only those variables can name (one client's portal invites, one document's share
   *  links), resolved in `onSuccess` from the variables that call actually used. */
  invalidateKeys?: (readonly unknown[])[] | ((variables: TVariables) => (readonly unknown[])[])
}

export function useApiMutation<TVariables = unknown, TData = unknown>(
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  urlOrFn: string | ((variables: TVariables) => string),
  options?: UseApiMutationOptions<TVariables, TData>,
) {
  const queryClient = useQueryClient()
  const { invalidateKeys, onSuccess, ...mutationOptions } = options ?? {}

  return useMutation<TData, ApiError, TVariables>({
    mutationFn: (variables) => {
      const url = typeof urlOrFn === "function" ? urlOrFn(variables) : urlOrFn
      // A file upload mutation (e.g. useUploadAttachment/useUploadReceivedInvoice) passes an already-
      // built `FormData` as its variables — passed straight through, never `JSON.stringify`-ed (which
      // would turn it into the useless string `"{}"`, `FormData` exposing none of its entries as
      // enumerable own properties). `authenticatedFetch`'s own `isFormData` check is what then skips
      // forcing a JSON Content-Type for it.
      const body =
        method === "DELETE" || variables === undefined
          ? undefined
          : variables instanceof FormData
            ? variables
            : JSON.stringify(variables)
      return apiFetch<TData>(url, { method, body })
    },
    ...mutationOptions,
    onSuccess: (data, variables, onMutateResult, context) => {
      const keys = typeof invalidateKeys === "function" ? invalidateKeys(variables) : (invalidateKeys ?? [])
      for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
      return onSuccess?.(data, variables, onMutateResult, context)
    },
  })
}
