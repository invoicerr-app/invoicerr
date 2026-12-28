import { useFormContext } from "react-hook-form"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { useDocumentFormReadOnly } from "@/components/documents/document-form-readonly"
import { DocumentFieldValue } from "@/components/documents/field-value"
import { isEmptyFieldValue } from "@/components/documents/list-fields"
import { sourceIdFrom } from "@/components/documents/use-select-all-rows-of-source"
import { FormField, FormGroup, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import type { DocumentFieldDescriptor } from "@/components/documents/types"
import { useDocumentType, useSelectableRows } from "@/hooks/queries"

import { useConditionallyRequired } from "./primitive-fields"
import type { FieldRendererProps } from "./registry"

/** One source row, read through the source type's own line fields: the text that names it first,
 *  then every other value with its label. An optional number left at 0 (a discount) says nothing. */
function SourceRow({
  subFields,
  data,
}: Readonly<{
  subFields: DocumentFieldDescriptor[]
  data: Record<string, unknown>
}>) {
  const shown = subFields.filter((sub) => {
    const value = data[sub.key]
    if (sub.kind === "hiddenReference" || isEmptyFieldValue(value)) return false
    return !(sub.kind === "number" && !sub.required && value === 0)
  })
  const name = shown.find((sub) => sub.kind === "text" || sub.kind === "longText")
  return (
    <span className="min-w-0">
      {name && <span className="block">{String(data[name.key])}</span>}
      <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
        {shown
          .filter((sub) => sub !== name)
          .map((sub) => (
            <span key={sub.key}>
              {sub.label} <DocumentFieldValue field={sub} value={data[sub.key]} data={data} />
            </span>
          ))}
      </span>
    </span>
  )
}

/**
 * Renders a 'rowSelection' field: a checklist of the CURRENT rows of whatever document
 * `field.sourceField` (a sibling 'reference' field on this same document) names, fetched LIVE through
 * GET /documents/types/:typeId/fields/:fieldKey/rows (useSelectableRows) every time this renders —
 * never a snapshot taken once and cached, because the whole point of this kind is to track a source
 * that can move (see the backend's row-selection/row-selection.ts, decision 3). A previously selected
 * id that the fetch no longer lists is shown as its own, explicit "no longer available" row rather
 * than silently dropped or rendered blank: the backend is what actually BLOCKS saving over it
 * (validateRowSelections) — this is what lets the user see why before they even try.
 */
export function RowSelectionField({ field, name, documentTypeId }: FieldRendererProps) {
  const { t } = useTranslation()
  const { control, watch } = useFormContext()
  const sourceValue = field.sourceField ? watch(field.sourceField) : undefined
  const sourceId = sourceIdFrom(sourceValue)
  // A credit note's own `correctedLines` is `requiredIfPresent: 'invoice'` (required once THIS same
  // sibling `sourceField` resolves, never unconditionally) — the star indicator has to track that,
  // not `field.required` alone, or it would simply never show once "invoice" stopped being mandatory.
  const required = useConditionallyRequired(field)
  const readOnly = useDocumentFormReadOnly()

  const { data, isLoading: rowsLoading } = useSelectableRows(documentTypeId, field.key, sourceId)
  const { data: sourceDescriptor, isLoading: descriptorLoading } = useDocumentType(field.sourceEntity)
  const isLoading = rowsLoading || descriptorLoading
  // Without the rows or the descriptor that names them, nothing can be said about any line.
  const unreadable = !!sourceId && !isLoading && (!sourceDescriptor || !data)
  const rows = data?.rows ?? []
  const subFields = sourceDescriptor?.fields.find((f) => f.key === field.sourceArrayField)?.fields ?? []
  // A source row's money is in the source's currency, which this document locks its own to.
  const currency = watch("currency") as string | undefined

  return (
    <FormField
      control={control}
      name={name}
      render={({ field: rhfField }) => {
        const selected: string[] = Array.isArray(rhfField.value) ? rhfField.value : []
        const missing =
          isLoading || unreadable ? [] : selected.filter((id) => !rows.some((row) => row.id === id))

        const toggle = (id: string, checked: boolean) => {
          rhfField.onChange(checked ? [...selected, id] : selected.filter((existing) => existing !== id))
        }

        return (
          <FormItem data-cy={`document-field-${field.key}`}>
            <FormLabel
              required={required}
              description={field.helpText}
              helpDataCy={`document-field-${field.key}-help`}
            >
              {field.label}
            </FormLabel>
            <FormGroup className="space-y-2 rounded-md border p-3">
              {!sourceId && (
                <p
                  className="text-sm text-muted-foreground"
                  data-cy={`document-field-${field.key}-no-source`}
                >
                  {t("documents.form.rowSelection.selectSourceFirst")}
                </p>
              )}
              {sourceId && isLoading && (
                <p className="text-sm text-muted-foreground">{t("documents.form.rowSelection.loading")}</p>
              )}
              {unreadable && (
                <p
                  role="alert"
                  className="text-sm text-destructive"
                  data-cy={`document-field-${field.key}-error`}
                >
                  {t("common.emptyState.loadErrorTitle")} {t("common.emptyState.loadErrorHint")}
                </p>
              )}
              {sourceId && !isLoading && !unreadable && rows.length === 0 && (
                <p className="text-sm text-muted-foreground" data-cy={`document-field-${field.key}-empty`}>
                  {t("documents.form.rowSelection.noRows")}
                </p>
              )}

              {(isLoading || unreadable ? [] : rows).map((row) => (
                <label
                  key={row.id}
                  className="flex items-center gap-2 text-sm"
                  data-cy={`document-field-${field.key}-row-${row.id}`}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={selected.includes(row.id)}
                    onChange={(e) => toggle(row.id, e.target.checked)}
                    disabled={readOnly}
                    data-cy={`document-field-${field.key}-row-${row.id}-checkbox`}
                  />
                  <SourceRow subFields={subFields} data={{ ...row.data, currency }} />
                </label>
              ))}

              {missing.map((id) => (
                <div
                  key={id}
                  className="flex items-center justify-between gap-2 rounded-md border border-dashed border-destructive/50 p-2 text-sm text-destructive"
                  data-cy={`document-field-${field.key}-missing-${id}`}
                >
                  <span>{t("documents.form.rowSelection.missingRow")}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => toggle(id, false)}
                    disabled={readOnly}
                    dataCy={`document-field-${field.key}-missing-${id}-remove`}
                  >
                    {t("documents.form.rowSelection.removeMissing")}
                  </Button>
                </div>
              ))}
            </FormGroup>
            <FormMessage />
          </FormItem>
        )
      }}
    />
  )
}
