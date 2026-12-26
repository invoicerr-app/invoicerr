import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"

import type { ClientImportDuplicateMatchWire } from "@/hooks/queries"
import { formatServerMessages, type ServerMessage } from "@/lib/server-message"

/** The Detail column's own text for a `duplicate` row - names WHICH rule matched (email vs
 *  name+country) and WHERE the match is (an existing, already-saved client, or an earlier row of
 *  this same file), rather than the previous "Matches X" wording, which told a reader THAT a row
 *  collided but not with what kind of record or on what basis. Four i18n keys, one per
 *  (kind, matchedOn) pair - see `clients.import.preview.duplicateOf*` in the EN locale. */
function duplicateDetail(t: TFunction, duplicateOf: ClientImportDuplicateMatchWire | undefined): string {
  if (!duplicateOf) return ""
  if (duplicateOf.kind === "file") {
    return duplicateOf.matchedOn === "email"
      ? t("clients.import.preview.duplicateOfFileEmail", { row: duplicateOf.rowNumber })
      : t("clients.import.preview.duplicateOfFileNameCountry", { row: duplicateOf.rowNumber })
  }
  const name = duplicateOf.name || duplicateOf.contactEmail || ""
  return duplicateOf.matchedOn === "email"
    ? t("clients.import.preview.duplicateOfExistingEmail", { name })
    : t("clients.import.preview.duplicateOfExistingNameCountry", { name })
}

/** The Detail cell: one line per refusal, or what a duplicate row matched. `errorMessages` is the
 *  server's translatable form; `errors` holds the browser's own, already translated. */
export function ClientImportDetail({
  status,
  errors,
  errorMessages,
  duplicateOf,
}: {
  status: "valid" | "duplicate" | "rejected"
  errors?: string[]
  errorMessages?: ServerMessage[]
  duplicateOf?: ClientImportDuplicateMatchWire
}) {
  const { t } = useTranslation()
  if (status === "duplicate") return duplicateDetail(t, duplicateOf)
  if (status !== "rejected") return null
  const lines = errorMessages ? formatServerMessages(t, errorMessages) : (errors ?? [])
  return [...new Set(lines)].map((line) => <p key={line}>{line}</p>)
}
