import { useMemo } from "react"

import { findLineArrayFields } from "@/components/documents/totals-shape"
import type { DocumentTypeDescriptor } from "@/components/documents/types"
import { sourceIdFrom } from "@/components/documents/use-select-all-rows-of-source"
import { useDocumentType, useReferenceFields } from "@/hooks/queries"

export interface LinkedLines {
  descriptor: DocumentTypeDescriptor
  data: Record<string, unknown>
  /** The source record's line rounding, which the server applies to these rows. */
  priceRoundedFirst: boolean
}

/** The source rows a 'rowSelection' field has ticked, in the source's own order. */
export function selectedSourceRows(rows: unknown, selected: unknown): Record<string, unknown>[] {
  if (!Array.isArray(rows) || !Array.isArray(selected)) return []
  const ids = new Set(selected)
  return (rows as Record<string, unknown>[]).filter((row) => ids.has(row.$rowId))
}

/**
 * A document that selects another one's rows owns no lines of its own: what it is worth is those
 * rows, priced by the source type's line fields in the source's currency. Returns them in the shape
 * the sheet and the totals read, or null when the document has lines of its own or nothing ticked.
 */
export function useLinkedLines(
  descriptor: DocumentTypeDescriptor,
  values: Record<string, unknown>,
): LinkedLines | null {
  const field = descriptor.fields.find((f) => f.kind === "rowSelection" && !!f.sourceField)
  const sourceId = field?.sourceField ? sourceIdFrom(values[field.sourceField]) : undefined
  const { data: source } = useReferenceFields(field?.sourceEntity, sourceId)
  const { data: sourceDescriptor } = useDocumentType(field?.sourceEntity)
  const hasOwnLines = findLineArrayFields(descriptor).some((f) => {
    const rows = values[f.key]
    return Array.isArray(rows) && rows.length > 0
  })
  const selected = field ? values[field.key] : undefined
  const sourceArrayField = field?.sourceArrayField

  return useMemo(() => {
    if (hasOwnLines || !source || !sourceDescriptor || !sourceArrayField) return null
    const fields = source as Record<string, unknown>
    const rows = selectedSourceRows(fields[sourceArrayField], selected)
    if (rows.length === 0) return null
    return {
      descriptor: sourceDescriptor,
      data: { currency: fields.currency, [sourceArrayField]: rows },
      priceRoundedFirst: fields.linePriceRoundedFirst === true,
    }
  }, [hasOwnLines, source, sourceDescriptor, sourceArrayField, selected])
}
