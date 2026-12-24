import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import { TitleFieldValues } from "@/components/documents/field-value"
import { hasAnyValue, resolveListFields } from "@/components/documents/list-fields"
import type { DocumentInstance, DocumentTypeDescriptor } from "@/components/documents/types"

interface DocumentCardTitleProps {
  descriptor: DocumentTypeDescriptor
  instance: DocumentInstance
}

/**
 * A row's heading - the field(s) the descriptor's own `listItem.titleFields` names (see types.ts),
 * rendered through the same by-KIND formatter every value in this app goes through
 * (field-value.tsx), never a bespoke "how do I stringify a client" per type. Falls back to a plain
 * "<type label> #<short id>" only when the descriptor names nothing, or the named field(s) are all
 * unset on THIS instance - a mismatch case (see listItem's own doc comment), not the routine path.
 */
export function DocumentCardTitle({ descriptor, instance }: Readonly<DocumentCardTitleProps>) {
  const { t } = useTranslation()
  const titleFields = useMemo(
    () => resolveListFields(descriptor, descriptor.listItem?.titleFields),
    [descriptor],
  )
  const hasTitle = hasAnyValue(titleFields, instance.data)

  if (!hasTitle) {
    // The END of the id: its start is a timestamp, shared by records created around the same time.
    return (
      <span>
        {t("documents.list.item.fallbackTitle", { label: descriptor.label, id: instance.id.slice(-8) })}
      </span>
    )
  }

  return <TitleFieldValues fields={titleFields} data={instance.data} />
}
