import { useEffect } from "react"
import { useFormContext, useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"

import type { DocumentFieldDescriptor } from "@/components/documents/types"
import { useReferenceFields } from "@/hooks/queries"

/** Why a 'select' cannot be edited, if anything other than the whole form locks it. */
export function useSelectLock(field: DocumentFieldDescriptor, name: string) {
  const { t } = useTranslation()
  const { control, watch, setValue } = useFormContext()
  const lockedBy = useWatch({ control, name: field.readOnlyWhen ?? "__readOnlyWhen_unset__" })
  const lockedBySource = !!field.readOnlyWhen && !!lockedBy

  // `lockedFromReference` (types.ts): watch the named SIBLING 'reference'
  // field (e.g. a credit note's own "invoice"), and once it resolves to a real id, copy
  // `sourceKey` off that entity's raw fields (the SAME `getFields` mechanism `prefillFrom`,
  // array-field.tsx, already calls) onto THIS field, kept in sync for as long as the reference
  // stays set, disabled so the user never types a value that could silently disagree with it. No
  // reference picked yet (a brand-new record) leaves this field a normal, editable select: the
  // lock only ever engages once there is something concrete to follow.
  const lockedFrom = field.lockedFromReference
  const referenceValue = lockedFrom ? watch(lockedFrom.field) : undefined
  const referenceId = lockedFrom && typeof referenceValue === "string" ? referenceValue : undefined
  const { data: lockedFields } = useReferenceFields(lockedFrom?.entity, referenceId)
  const lockedValue =
    lockedFrom && referenceId && lockedFields && typeof lockedFields[lockedFrom.sourceKey] !== "undefined"
      ? String(lockedFields[lockedFrom.sourceKey])
      : undefined

  useEffect(() => {
    if (lockedValue === undefined) return
    setValue(name, lockedValue, { shouldValidate: true, shouldDirty: true })
  }, [lockedValue, name, setValue])

  let lockReason: string | undefined
  if (lockedBySource) lockReason = t("documents.form.select.readOnlyFromSource")
  else if (lockedValue !== undefined) lockReason = t("documents.form.select.lockedFromReference")
  return { isLocked: lockReason !== undefined, lockReason }
}
