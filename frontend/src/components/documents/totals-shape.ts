import type { DocumentFieldDescriptor, DocumentTypeDescriptor } from "./types"

/**
 * Extracts the currency value from document data.
 * Looks for a top-level field (kind 'select' or 'text') whose key contains 'currency' (case-insensitive).
 */
export function extractCurrency(
  descriptor: DocumentTypeDescriptor | undefined,
  data: Record<string, unknown>,
): string | null {
  const field = findCurrencyField(descriptor, data)
  return field ? (data[field.key] as string) : null
}

/**
 * The FIELD `extractCurrency` reads — for a caller that needs to know which one it was (the list's
 * secondary line skips it once the row's amount already names the currency), not just its value.
 */
export function findCurrencyField(
  descriptor: DocumentTypeDescriptor | undefined,
  data: Record<string, unknown>,
): DocumentFieldDescriptor | null {
  if (!descriptor?.fields) return null

  for (const field of descriptor.fields) {
    if ((field.kind === "select" || field.kind === "text") && field.key.toLowerCase().includes("currency")) {
      const value = data[field.key]
      if (typeof value === "string" && value) {
        return field
      }
    }
  }

  return null
}

/**
 * Finds all array fields that have both 'money' and 'number' subfields.
 * Mirrors compute-totals.ts's detection logic.
 */
export function findLineArrayFields(
  descriptor: DocumentTypeDescriptor | undefined,
): DocumentFieldDescriptor[] {
  if (!descriptor?.fields) return []

  const result: DocumentFieldDescriptor[] = []

  for (const field of descriptor.fields) {
    if (field.kind !== "array" || !field.fields) continue

    const hasMoney = field.fields.some((f) => f.kind === "money")
    const hasNumber = field.fields.some((f) => f.kind === "number")

    if (hasMoney && hasNumber) {
      result.push(field)
    }
  }

  return result
}

/** The shared first step of the three option-aware readers below: the type's first line array field
 *  and that field's rows in `values`. Null when there are no values, no line array, or a line shape
 *  with no `option` subfield (every type but "quote" today). */
export function optionLineRows(
  descriptor: DocumentTypeDescriptor,
  values: Record<string, unknown> | undefined,
): { firstArrayField: DocumentFieldDescriptor; rows: Record<string, unknown>[] } | null {
  const arrayFields = findLineArrayFields(descriptor)
  if (!values || arrayFields.length === 0) return null

  const firstArrayField = arrayFields[0]
  const hasOptionSubfield = firstArrayField.fields?.some((f) => f.key === "option")
  if (!hasOptionSubfield) return null

  const rows = Array.isArray(values[firstArrayField.key])
    ? (values[firstArrayField.key] as Record<string, unknown>[])
    : []
  return { firstArrayField, rows }
}
