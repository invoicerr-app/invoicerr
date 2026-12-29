import type { ActionResult } from "@/components/documents/types"
import { apiFetch, useApiMutation } from "@/hooks/use-api-query"
import { answeringDeclarationQuestion } from "@/lib/declaration-question"
import { queryKeys } from "@/lib/query-keys"

interface RunActionVariables {
  typeId: string
  actionId: string
  documentId?: string
  data: Record<string, unknown>
  /** The action's OWN params (see DocumentActionDescriptor.params), a separate namespace from `data`. */
  params?: Record<string, unknown>
}

/** Runs one declared action of one document type (e.g. "save-draft"), native or attached by a third
 *  party: this hook never knows which. A 501 means the action is declared on the descriptor but has
 *  no implementation registered yet (see ApiError.status). */
export function useRunDocumentAction() {
  return useApiMutation<RunActionVariables, ActionResult>("POST", "", {
    invalidateKeys: [queryKeys.documents.all()],
    mutationFn: (vars) =>
      answeringDeclarationQuestion((alreadyDeclared) =>
        apiFetch<ActionResult>(`/api/documents/types/${vars.typeId}/actions/${vars.actionId}`, {
          method: "POST",
          body: JSON.stringify(
            alreadyDeclared === undefined ? vars : { ...vars, params: { ...vars.params, alreadyDeclared } },
          ),
        }),
      ),
  })
}
