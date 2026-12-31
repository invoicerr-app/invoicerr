import { type Control, useWatch } from "react-hook-form"

import type { DocumentActionDescriptor } from "@/components/documents/types"

/** Whether a saved record offers `action` at all, before its own status gate: a record that holds a
 *  number is never offered "delete", whatever its status, and an action the descriptor withholds from a
 *  value of the record's data is not offered either; the server refuses both too. */
export function isOfferedOnRecord(
  action: DocumentActionDescriptor,
  displayNumber: string | null | undefined,
  data?: Record<string, unknown>,
) {
  const excluded = action.unavailableWhen
  if (excluded && data?.[excluded.field] === excluded.equals) return false
  return !(action.id === "delete" && displayNumber)
}

/** The live form values the actions' `unavailableWhen` read, for a screen that has no saved record. */
export function useExclusionData(control: Control, actions: DocumentActionDescriptor[]) {
  const keys = actions.flatMap((action) => action.unavailableWhen?.field ?? [])
  const values = useWatch({ control, name: keys })
  return Object.fromEntries(keys.map((key, i) => [key, values[i]]))
}
