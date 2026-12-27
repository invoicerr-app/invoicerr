import { useContext } from "react"
import { useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"

import { DocumentPaper } from "@/components/documents/document-paper"
import {
  DocumentTotals,
  computeDocumentTotals,
  formatTotal,
  useDocumentOptionTotals,
  useDocumentTotals,
} from "@/components/documents/document-totals"
import { LineRoundingContext } from "@/components/documents/line-rounding"
import type { DocumentFieldDescriptor, DocumentTypeDescriptor } from "@/components/documents/types"
import { findClientReferenceField } from "@/components/documents/types"
import { useLinkedLines } from "@/components/documents/use-linked-lines"
import { LtrValue } from "@/components/ui/ltr-value"
import { useCompany, useReferenceResolve } from "@/hooks/queries"
import { useIsSalesTax } from "@/hooks/use-is-sales-tax"

/** Whether a field is "table-shaped": a set of ROWS rather than one scalar value: 'array' (line
 *  items) and 'rowSelection' (a credit note's own "which lines does this correct" picker) are the
 *  two kinds today. Both get their own "Lines" step, regardless of `required`: see `buildSteps`'s
 *  own header for the full criterion. */
export function isLinesKind(field: DocumentFieldDescriptor): boolean {
  return field.kind === "array" || field.kind === "rowSelection"
}

/** The running total in the footer on a phone. A quote with options has no single total to show. */
export function DocumentFooterTotal({ descriptor }: { descriptor: DocumentTypeDescriptor }) {
  const { t } = useTranslation()
  const ownTotals = useDocumentTotals(descriptor)
  const optionTotals = useDocumentOptionTotals(descriptor)
  const linkedLines = useLinkedLines(descriptor, useWatch() as Record<string, unknown>)
  const { data: company } = useCompany()
  const isSalesTax = useIsSalesTax()
  const priceRoundedFirst = useContext(LineRoundingContext)
  const totals = linkedLines
    ? computeDocumentTotals(
        linkedLines.descriptor,
        linkedLines.data,
        undefined,
        company?.exemptVat,
        isSalesTax,
        { priceRoundedFirst },
      )
    : ownTotals
  if (!totals || optionTotals) return null
  return (
    <div data-cy="document-create-footer-total">
      <p className="text-xs text-muted-foreground">{t("documents.totals.gross")}</p>
      <p className="amount text-xl leading-tight">
        <LtrValue>{formatTotal(totals.grossMinor, totals.currency)}</LtrValue>
      </p>
    </div>
  )
}

/** The live sheet beside the form: what the client will read, rebuilt on every change. */
export function DocumentLivePreview({ descriptor }: { descriptor: DocumentTypeDescriptor }) {
  const { t } = useTranslation()
  const totals = useDocumentTotals(descriptor)
  // Scoped to this component so a keystroke re-renders the preview, never the whole dialog.
  const values = useWatch() as Record<string, unknown>
  const linkedLines = useLinkedLines(descriptor, values)

  const clientField = findClientReferenceField(descriptor)
  const clientId = clientField ? (values[clientField.key] as string | undefined) : undefined
  const { data: resolvedClient } = useReferenceResolve(
    clientField ? "client" : undefined,
    clientId || undefined,
  )

  const lineFields = descriptor.fields.filter(isLinesKind)
  const lineCount = lineFields.reduce((sum, field) => {
    const rows = values[field.key]
    return sum + (Array.isArray(rows) ? rows.length : 0)
  }, 0)

  const notesField = descriptor.fields.find((field) => field.key === "notes" && field.kind === "longText")
  const notes = notesField ? (values[notesField.key] as string | undefined) : undefined

  // A document type with no line items (an expense) has nothing to total: no "add a line" hint.
  const noTotalsHint =
    lineFields.length > 0 ? (
      <p className="text-sm text-muted-foreground">{t("documents.form.stepped.recap.noTotals")}</p>
    ) : undefined
  const formTotals = totals ? <DocumentTotals descriptor={descriptor} /> : noTotalsHint
  // Linked lines are totalled by the sheet itself.
  const previewTotals = linkedLines ? undefined : formTotals

  return (
    <div className="space-y-5">
      <DocumentPaper descriptor={descriptor} data={values} totals={previewTotals} linkedLines={linkedLines} />
      <dl className="space-y-2 text-sm" data-cy="document-create-recap">
        {clientField && (
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted-foreground">{t("documents.form.stepped.recap.clientLabel")}</dt>
            <dd className="font-medium text-foreground" data-cy="document-create-recap-client">
              {resolvedClient?.label ?? t("documents.form.stepped.recap.noClient")}
            </dd>
          </div>
        )}
        {lineFields.length > 0 && (
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted-foreground">{t("documents.form.stepped.recap.lineCountLabel")}</dt>
            <dd className="font-medium text-foreground" data-cy="document-create-recap-line-count">
              {t("documents.form.stepped.recap.lineCountValue", { count: lineCount })}
            </dd>
          </div>
        )}
        {notesField && notes && (
          <div className="space-y-1">
            <dt className="text-muted-foreground">{t("documents.form.stepped.recap.notesTitle")}</dt>
            <dd className="whitespace-pre-wrap text-foreground" data-cy="document-create-recap-notes">
              {notes}
            </dd>
          </div>
        )}
      </dl>
    </div>
  )
}
