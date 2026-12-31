import { useMutation, useQueryClient } from "@tanstack/react-query"

import { apiFetch, useApiMutation, useApiQuery } from "@/hooks/use-api-query"
import { authenticatedFetch } from "@/hooks/use-fetch"
import { answeringDeclarationQuestion } from "@/lib/declaration-question"
import { responseErrorMessage } from "@/lib/download"
import { queryKeys } from "@/lib/query-keys"

/**
 * One row from `GET /api/documents/declarations` — mirrors the backend's `DeclarationListEntry`
 * (documents/reporting/list-declarations.ts). A DECLARATION, never an ordinary post-deposit
 * conformity poll event (pdp/ksef/chorus-pro — those stay on the per-document
 * `useDocumentAuthorityEvents`): see that backend file's own header for how the two are told apart.
 * `statusCode`/`statusText`/`reason` are shown VERBATIM, never translated by this app's own copy when
 * unrecognized — same convention `DocumentAuthorityEvent` already holds on the per-document timeline.
 * `countryCode` is absent (never null) only in the unreachable case where a historical event's own
 * `providerId` was later removed from every country's `reporting/data/*.json` file.
 */
export interface DeclarationEntry {
  id: string
  documentId: string
  typeId: string
  displayNumber: string | null
  providerId: string
  countryCode?: string
  statusCode: string
  statusText: string | null
  reason: string | null
  observedAt: string
  payment?: { amountMinor: number; currency: string; paidAt: string; cancelled: boolean } | null
  actorName?: string | null
  /** Whether this row can still be retried or marked done. */
  resolvable?: boolean
}

/** Mirrors the backend's `ListDeclarationsResult`. `hasObligation` is absent (never a guessed
 *  `false`) only when the active company's own country cannot be resolved at all — see the backend's
 *  own header on why that stays distinct from "resolved, but genuinely no obligation". */
export interface DeclarationsListResponse {
  declarations: DeclarationEntry[]
  pageCount: number
  statusCodes: string[]
  hasObligation?: boolean
}

/**
 * The company-wide "Declarations" screen's own backing query — every declarative-reporting event
 * journaled for the active company, across every document, most recent first. `status`, when given,
 * narrows to an EXACT `statusCode` match (see the backend's own `listDeclarations` header on why a
 * fuzzy match was never worth building for this small, provider-defined vocabulary).
 */
export function useDeclarations(page: number, status?: string) {
  const query = new URLSearchParams({ page: String(page) })
  if (status) query.set("status", status)
  return useApiQuery<DeclarationsListResponse>(
    queryKeys.declarations.list(page, status),
    `/api/documents/declarations?${query.toString()}`,
  )
}

export function useRetryDeclaration() {
  return useApiMutation<string>("POST", "", {
    invalidateKeys: [queryKeys.declarations.all(), queryKeys.documents.all()],
    mutationFn: (id) =>
      answeringDeclarationQuestion(
        (alreadyDeclared) =>
          apiFetch(`/api/documents/declarations/${id}/retry`, {
            method: "POST",
            body: JSON.stringify({ alreadyDeclared }),
          }),
        "retry",
      ),
  })
}

export function useMarkDeclarationDone() {
  return useApiMutation<string>("POST", "", {
    invalidateKeys: [queryKeys.declarations.all(), queryKeys.documents.all()],
    mutationFn: (id) => apiFetch(`/api/documents/declarations/${id}/mark-done`, { method: "POST" }),
  })
}

export type PeriodStatus = "due" | "overdue" | "exported" | "changed" | "filed"

export interface PeriodUndeterminedDocument {
  documentId: string
  label: string
  reason: string
}

/** Mirrors the backend's `PeriodListEntry` (documents/reporting/period/period-declarations.ts). */
export interface PeriodDeclarationEntry {
  obligationId: string
  authorityName: string | null
  periodKind: string
  periodKey: string
  start: string
  end: string
  dueDate: string
  status: PeriodStatus
  version: number | null
  exportedAt: string | null
  filedAt: string | null
  documentCount: number
  undetermined: PeriodUndeterminedDocument[]
  currency: string
  formatIds: string[]
}

export interface PeriodRequest {
  obligationId: string
  periodKey: string
}

export interface PeriodExportRequest extends PeriodRequest {
  channelId?: string
}

export interface PeriodExportDownload {
  blob: Blob
  filename: string
}

/** The file name a `Content-Disposition: attachment; filename="..."` header carries, if any. */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  const match = header?.match(/filename="([^"]+)"/)
  return match?.[1] ?? fallback
}

export function usePeriodDeclarations() {
  return useApiQuery<PeriodDeclarationEntry[]>(
    queryKeys.declarations.periods(),
    "/api/documents/declarations/periods",
  )
}

export function useExportPeriodDeclaration() {
  const queryClient = useQueryClient()
  return useMutation<PeriodExportDownload, Error, PeriodExportRequest>({
    mutationFn: async (request) => {
      const response = await authenticatedFetch("/api/documents/declarations/periods/export", {
        method: "POST",
        body: JSON.stringify(request),
      })
      if (!response.ok) throw new Error(await responseErrorMessage(response))
      return {
        blob: await response.blob(),
        filename: filenameFromDisposition(
          response.headers.get("Content-Disposition"),
          `${request.obligationId}-${request.periodKey}.csv`,
        ),
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.declarations.periods() }),
  })
}

export function useMarkPeriodFiled() {
  return useApiMutation<PeriodRequest>("POST", "/api/documents/declarations/periods/filed", {
    invalidateKeys: [queryKeys.declarations.periods()],
  })
}
