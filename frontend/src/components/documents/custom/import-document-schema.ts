import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { z } from "zod"

import { withFreeRates } from "@/components/documents/free-rate"

import { buildZodSchema, defaultValuesFor } from "@/components/documents/schema"
import type { DocumentFieldDescriptor } from "@/components/documents/types"

/**
 * The import form holds values that are not descriptor fields. zod strips every undeclared key before
 * the submit handler sees the values, so each one must be declared here.
 */
export function buildImportSchema(fields: DocumentFieldDescriptor[], originalNumberRequired: string) {
  return buildZodSchema(fields).extend({
    originalNumber: z.string().trim().min(1, originalNumberRequired),
    transmissionSdiId: z.string(),
    transmissionKsefNumber: z.string(),
    transmissionPaReference: z.string(),
    transmissionAtcud: z.string(),
  })
}

export function importDefaultValues(fields: DocumentFieldDescriptor[]) {
  return {
    ...defaultValuesFor(fields),
    originalNumber: "",
    transmissionSdiId: "",
    transmissionKsefNumber: "",
    transmissionPaReference: "",
    transmissionAtcud: "",
  }
}

/** The descriptor's fields as the import form takes them, and the schema that validates them. */
export function useImportForm(descriptorFields: DocumentFieldDescriptor[]) {
  const { t } = useTranslation()
  return useMemo(() => {
    const fields = withFreeRates(descriptorFields, t("documents.custom.importDocument.freeRateHelp"))
    return {
      fields,
      schema: buildImportSchema(fields, t("documents.custom.importDocument.originalNumberRequired")),
    }
  }, [descriptorFields, t])
}
