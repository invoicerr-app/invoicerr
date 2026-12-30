import { useTranslation } from "react-i18next"

import type { LineTotalWarning } from "@/components/documents/use-document-form"
import { ProseHelp } from "@/components/ui/prose-help"
import { formatServerMessage } from "@/lib/server-message"

const IMPORT_KEY = "documents.messages.receivedInvoices.importFieldRefused"

const TYPE_KEY = "documents.messages.receivedInvoices.unknownDocumentType"

const hasKey = (key: string) => (warning: LineTotalWarning) =>
  typeof warning !== "string" && warning.key === key
const isImportWarning = hasKey(IMPORT_KEY)
const isTypeWarning = hasKey(TYPE_KEY)

// A status the user acts on, the server's figures behind its `?`: the values a received deposit was
// kept without, and the supplier's own lines and totals disagreeing.
// A legacy message is a bare sentence (see `LineTotalWarning`): shown as-is, never passed to `t()`.
export function LineTotalWarnings({ warnings }: Readonly<{ warnings?: LineTotalWarning[] }>) {
  const { t } = useTranslation()
  if (!warnings?.length) return null
  const groups = [
    {
      title: t("documents.form.documentTypeWarningTitle"),
      dataCy: "document-type-warning",
      messages: warnings.filter(isTypeWarning),
    },
    {
      title: t("documents.form.importWarningsTitle"),
      dataCy: "document-import-warnings",
      messages: warnings.filter(isImportWarning),
    },
    {
      title: t("documents.form.lineTotalWarningsTitle"),
      dataCy: "document-line-total-warnings",
      messages: warnings.filter((warning) => !isImportWarning(warning) && !isTypeWarning(warning)),
    },
  ]
  return groups
    .filter((group) => group.messages.length > 0)
    .map((group) => (
      <ProseHelp key={group.dataCy} tone="warning" title={group.title} dataCy={group.dataCy}>
        {group.messages.map((warning) =>
          typeof warning === "string" ? warning : formatServerMessage(t, warning),
        )}
      </ProseHelp>
    ))
}
