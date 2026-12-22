import { useContext, useId, useState } from "react"
import { ChevronDown, Plus, Trash2 } from "lucide-react"
import { useFieldArray, useFormContext, useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"

import { DocumentField } from "@/components/documents/document-field"
import {
  DocumentFormReadOnlyProvider,
  useDocumentFormReadOnly,
} from "@/components/documents/document-form-readonly"
import { formatTotal } from "@/components/documents/document-totals"
import { formatUnitPrice, LineRoundingContext, lineNetMinor } from "@/components/documents/line-rounding"
import type { DocumentFieldDescriptor } from "@/components/documents/types"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { FieldLabel, fieldHelpId, fieldLockId } from "@/components/ui/field-help"
import { fetchPrefillFields } from "@/hooks/queries"

import { type TextFieldCatalog, TextField } from "./primitive-fields"
import type { FieldRendererProps } from "./registry"

/**
 * The "quantity × unit price, less any discount" a row's own subfields describe — same field-KIND
 * detection `document-totals.tsx`'s `computeDocumentTotals` uses for the document-wide totals, so a
 * descriptor never has to name this shape by key. `undefined` when the row has no money subfield at
 * all (an array field that isn't priced lines, e.g. a plain list of identifiers): this is a mobile
 * convenience preview, not a value the form stores or a total anything downstream reads.
 */
function detectPriceFields(rowFields: DocumentFieldDescriptor[]) {
  const moneyField = rowFields.find((f) => f.kind === "money")
  const numberField = rowFields.find((f) => f.kind === "number" && !f.key.toLowerCase().includes("discount"))
  const discountField = rowFields.find((f) => f.kind === "number" && f.key.toLowerCase().includes("discount"))
  return { moneyField, numberField, discountField }
}

/**
 * A 'select' target's stored value is always a string (field-kinds.ts's own 'select' validator); an
 * entity's raw field (e.g. `Article.vatRate`) might be a plain number. This is the ONE, generic
 * coercion `prefillFrom` needs — keyed by the TARGET field's own descriptor, never by which entity or
 * document type is involved, the same discipline every other kind-generic piece of this form already
 * holds. Every other kind's value is copied verbatim: a 'money'/'number' field wants a number (which
 * is exactly what an Article's `unitPrice` already is), a 'text' field wants a string either way.
 *
 * A 'select' field carrying `legacyOptions` (the VAT-rate catalog migration, vat-rates/registry.ts)
 * is the one case a plain `String(value)` used to get wrong: an Article's `vatRate` is still the OLD
 * bare percentage (e.g. `20`), but the field's own `options` (what the SearchSelect trigger actually
 * looks a label up in — primitive-fields.tsx's `SelectField`) now hold catalog ids, not percentages.
 * Resolved by finding the matching `legacyOptions` index and storing the catalog id at that SAME
 * index in `options` instead — compared NUMERICALLY (`20` === `20.0`), since an entity's raw field is
 * never guaranteed to stringify identically to the catalog's own `String(rate.rate)`. Two catalog ids
 * can legally share one percentage (e.g. two 0% categories, see it.json's `it-esente`/
 * `it-non-imponibile`) — the FIRST match, catalog order, wins; a one-click convenience the user can
 * still correct by hand, never a silent wrong pick of legal consequence.
 */
export function coercePrefillValue(
  targetField: DocumentFieldDescriptor | undefined,
  value: unknown,
): unknown {
  if (value === undefined || value === null) return value
  if (targetField?.kind !== "select") return value

  const legacyOptions = targetField.legacyOptions ?? []
  const options = targetField.options ?? []
  const numericValue = Number(value)
  if (legacyOptions.length && options.length && Number.isFinite(numericValue)) {
    const legacyIndex = legacyOptions.findIndex((option) => Number(option.value) === numericValue)
    if (legacyIndex !== -1 && options[legacyIndex]) return options[legacyIndex].value
  }
  return String(value)
}

/** The row values a catalog pick maps onto, or null when the entity has nothing to copy. */
async function resolvePrefillValues(
  entity: string,
  id: string,
  map: Record<string, string>,
  rowFields: DocumentFieldDescriptor[],
): Promise<Record<string, unknown> | null> {
  const sourceFields = await fetchPrefillFields(entity, id)
  if (!sourceFields) return null

  const values: Record<string, unknown> = {}
  for (const [rowKey, sourceKey] of Object.entries(map)) {
    const targetField = rowFields.find((rowField) => rowField.key === rowKey)
    values[rowKey] = coercePrefillValue(targetField, sourceFields[sourceKey])
  }
  return values
}

interface LineRowCardProps {
  arrayFieldKey: string
  name: string
  index: number
  rowFields: DocumentFieldDescriptor[]
  documentTypeId?: string
  onRemove: () => void
  removeLabel: string
  /** Makes the designation field search the catalog as the user types. */
  designationCatalog?: TextFieldCatalog
  /** Issue #468 (point 3): disables the remove button. Individual row FIELDS disable themselves
   *  generically through `DocumentFormReadOnlyProvider` (they render through `DocumentField`, same as
   *  every top-level field) - only this component's own button needs the flag explicitly. */
  readOnly?: boolean
}

/**
 * One line, as a mobile-first card: the row's FIRST subfield (every descriptor that reuses this
 * shape declares its free-text designation there — description.tsx's own header on `invoice.
 * descriptor.ts`) spans the full width up top, a live subtotal preview sits at its right when the
 * row prices something, and everything else wraps into a 2-column grid below — 3 at `sm:` and up,
 * unchanged from before this card treatment. Owner feedback (2026-09-16): the previous flat grid of
 * 4-6 equally-sized fields read as "too compressed" at 390px, with no visual anchor for which field
 * was the one that actually names the line.
 */
function LineRowCard({
  arrayFieldKey,
  name,
  index,
  rowFields,
  documentTypeId,
  onRemove,
  removeLabel,
  designationCatalog,
  readOnly = false,
}: LineRowCardProps) {
  const { t } = useTranslation()
  const {
    control,
    watch,
    formState: { errors },
  } = useFormContext()
  const [headField, ...restFields] = rowFields
  const { moneyField, numberField, discountField } = detectPriceFields(rowFields)

  const rowPath = `${name}.${index}`
  const row = useWatch({ control, name: rowPath }) as Record<string, unknown> | undefined
  const headValue = headField ? row?.[headField.key] : undefined
  // On a phone a filled line folds into one readable summary; a new or invalid one stays open.
  const [open, setOpen] = useState(() => typeof headValue !== "string" || headValue.trim() === "")
  const rowErrors = (errors as Record<string, unknown[] | undefined>)[name]?.[index]
  const expanded = open || !!rowErrors
  const currency = moneyField?.currencyField ? watch(moneyField.currencyField) : moneyField?.currency

  const priceRoundedFirst = useContext(LineRoundingContext)

  let subtotal: string | null = null
  if (moneyField && row) {
    const unitPriceRaw = row[moneyField.key]
    if (typeof unitPriceRaw === "number") {
      const quantityRaw = numberField ? row[numberField.key] : undefined
      const quantity = typeof quantityRaw === "number" ? quantityRaw : 1
      const discountRaw = discountField ? row[discountField.key] : undefined
      const discountPercent = typeof discountRaw === "number" ? discountRaw : 0
      const minor = lineNetMinor(
        unitPriceRaw,
        quantity,
        discountPercent,
        currency || "EUR",
        priceRoundedFirst,
      )
      subtotal = formatTotal(minor, currency)
    }
  }

  const quantity = numberField ? row?.[numberField.key] : undefined
  const unitPrice = moneyField ? row?.[moneyField.key] : undefined
  const summaryLine = [
    typeof quantity === "number" ? String(quantity) : null,
    typeof unitPrice === "number" ? formatUnitPrice(unitPrice, currency || "EUR", priceRoundedFirst) : null,
  ]
    .filter(Boolean)
    .join(" × ")

  return (
    <div className="rounded-md border p-4" data-cy={`document-field-${arrayFieldKey}-row-${index}`}>
      {!expanded && (
        <button
          type="button"
          className="focus-ring flex w-full items-start justify-between gap-3 rounded-sm text-start sm:hidden"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          data-cy={`document-field-${arrayFieldKey}-row-${index}-summary`}
        >
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-foreground">
              {typeof headValue === "string" ? headValue : ""}
            </span>
            {summaryLine && (
              <span className="mt-0.5 block text-[13.5px] text-muted-foreground">{summaryLine}</span>
            )}
          </span>
          {subtotal && <span className="amount shrink-0 text-[15px] text-foreground">{subtotal}</span>}
        </button>
      )}
      <div className={cn("space-y-3", !expanded && "max-sm:hidden")}>
        {/* Column on mobile so the designation gets the FULL row width instead of sharing it with the
          subtotal/remove cluster (that pairing squeezed the one field a user actually reads down to
          about half the screen) — back to one row at `sm:` and up, unchanged from before. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
          {headField && (
            <div className="w-full sm:min-w-0 sm:flex-1">
              {designationCatalog && headField.kind === "text" ? (
                <TextField
                  field={headField}
                  name={`${rowPath}.${headField.key}`}
                  documentTypeId={documentTypeId}
                  catalog={designationCatalog}
                />
              ) : (
                <DocumentField
                  field={headField}
                  name={`${rowPath}.${headField.key}`}
                  documentTypeId={documentTypeId}
                />
              )}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 sm:mt-1 sm:shrink-0">
            {subtotal && (
              <span
                className="amount text-[15px] text-foreground"
                data-cy={`document-field-${arrayFieldKey}-row-${index}-subtotal`}
              >
                {subtotal}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0"
              onClick={onRemove}
              disabled={readOnly}
              tooltip={removeLabel}
              dataCy={`document-field-${arrayFieldKey}-remove-row-${index}`}
              aria-label={removeLabel}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-3">
          {restFields.map((rowField) => (
            <DocumentField
              key={rowField.key}
              field={rowField}
              name={`${rowPath}.${rowField.key}`}
              documentTypeId={documentTypeId}
            />
          ))}
        </div>
        {expanded && !rowErrors && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full sm:hidden"
            onClick={() => setOpen(false)}
            dataCy={`document-field-${arrayFieldKey}-row-${index}-fold`}
          >
            <ChevronDown className="size-4 rotate-180" aria-hidden="true" />
            {t("documents.form.array.foldRow")}
          </Button>
        )}
      </div>
    </div>
  )
}

/**
 * The one recursive core kind: a row is just another `data` object rendered against `field.fields`
 * — the same DocumentField every top-level field goes through, which is what makes "a table of
 * sub-fields" a structural feature of the core rather than a per-document-type special case.
 */
// No single react-hook-form field backs the array, so the rows container names itself as a group.
export function ArrayField({ field, name, documentTypeId }: FieldRendererProps) {
  const { t } = useTranslation()
  const {
    control,
    setValue,
    formState: { errors },
  } = useFormContext()
  const { fields: rows, append, remove } = useFieldArray({ control, name })
  const rowFields = field.fields ?? []
  const formReadOnly = useDocumentFormReadOnly()
  const lockedBy = useWatch({ control, name: field.readOnlyWhen ?? "__readOnlyWhen_unset__" })
  const lockedBySource = !!field.readOnlyWhen && !!lockedBy
  const readOnly = formReadOnly || lockedBySource
  const groupId = useId()

  const emptyRow = Object.fromEntries(rowFields.map((rowField) => [rowField.key, undefined]))
  const applyPrefill = (index: number, values: Record<string, unknown>) => {
    for (const [rowKey, value] of Object.entries(values)) {
      setValue(`${name}.${index}.${rowKey}`, value, { shouldDirty: true, shouldValidate: true })
    }
  }
  const arrayError = (errors as Record<string, { message?: string }>)[name]?.message

  return (
    <div className="space-y-3" data-cy={`document-field-${field.key}`}>
      {/* Bumped past the plain field-label size — this is the one array field a document form
          reliably has (lines), and at 390px it reads as the form's own "section", not just another
          field, now that each row is its own card rather than a dense inline grid. */}
      <FieldLabel
        className="text-base font-semibold"
        required={field.required}
        id={`${groupId}-label`}
        description={field.helpText}
        descriptionId={fieldHelpId(groupId)}
        helpDataCy={`document-field-${field.key}-help`}
        lockReason={lockedBySource ? t("documents.form.array.readOnlyFromSource") : undefined}
        lockReasonId={fieldLockId(groupId)}
        lockDataCy={`document-field-${field.key}-lock`}
      >
        {field.label}
      </FieldLabel>

      <DocumentFormReadOnlyProvider value={readOnly}>
        <div
          role="group"
          aria-labelledby={`${groupId}-label`}
          aria-describedby={
            [field.helpText && fieldHelpId(groupId), lockedBySource && fieldLockId(groupId)]
              .filter(Boolean)
              .join(" ") || undefined
          }
          className="space-y-4 sm:space-y-3"
        >
          {rows.map((row, index) => (
            <LineRowCard
              key={row.id}
              arrayFieldKey={field.key}
              name={name}
              index={index}
              rowFields={rowFields}
              documentTypeId={documentTypeId}
              onRemove={() => remove(index)}
              removeLabel={t("documents.form.array.removeRow")}
              readOnly={readOnly}
              designationCatalog={
                field.prefillFrom
                  ? {
                      entity: field.prefillFrom.entity,
                      onSelect: async (id) => {
                        const values = await resolvePrefillValues(
                          field.prefillFrom!.entity,
                          id,
                          field.prefillFrom!.map,
                          rowFields,
                        )
                        if (values) applyPrefill(index, values)
                      },
                    }
                  : undefined
              }
            />
          ))}
        </div>
      </DocumentFormReadOnlyProvider>

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => append(emptyRow)}
        disabled={readOnly}
        dataCy={`document-field-${field.key}-add-row`}
      >
        <Plus className="me-2 h-4 w-4" />
        {t("documents.form.array.addRow")}
      </Button>

      {arrayError && <p className="text-sm font-medium text-destructive">{arrayError}</p>}
    </div>
  )
}
