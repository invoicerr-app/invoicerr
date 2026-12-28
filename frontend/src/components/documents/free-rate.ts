import type { DocumentFieldDescriptor } from "./types"

/** A rate field of a form that also takes a rate its list does not offer. */
export type FreeRateField = DocumentFieldDescriptor & { allowFreeRate?: boolean }

/** The stored form of a rate from 0 to 100, or null when the text is not one. */
export function parseFreeRate(text: string): string | null {
  const match = /^\s*(\d{1,3}(?:[.,]\d+)?)\s*%?\s*$/.exec(text)
  if (!match) return null
  const rate = Number(match[1].replace(",", "."))
  return rate <= 100 ? String(rate) : null
}

/** Opens every rate-catalog field, nested rows included, to a rate missing from its list. */
export function withFreeRates(fields: DocumentFieldDescriptor[], helpText: string): FreeRateField[] {
  return fields.map((field) => {
    if (field.fields) return { ...field, fields: withFreeRates(field.fields, helpText) }
    // Only rate-catalog fields carry `legacyOptions`.
    if (!field.legacyOptions?.length || !field.allowCustomValue) return field
    return { ...field, allowFreeRate: true, helpText }
  })
}
