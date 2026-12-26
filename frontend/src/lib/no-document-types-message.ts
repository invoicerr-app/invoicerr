import type { TFunction } from "i18next"

/** Why no document type is available, in the reader's language. */
export function noDocumentTypesMessage(
  t: TFunction,
  result: { code?: string; reason?: string } | undefined,
  fallbackKey: string,
): string {
  if (result?.code === "COUNTRY_NOT_SUPPORTED") return t("documents.unavailable.countryNotSupported")
  if (result?.code === "COUNTRY_UNRESOLVED") return t("documents.unavailable.countryUnresolved")
  return result?.reason ?? t(fallbackKey)
}
