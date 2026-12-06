import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  isMultiTargetReference,
  type DocumentFieldDescriptor,
  type MultiTargetReferenceValue,
} from "@/components/documents/types"
import { isEmptyFieldValue } from "@/components/documents/list-fields"
import { downloadAttachment, useReferenceResolve } from "@/hooks/queries"
import { openBlob } from "@/lib/download"
import { decimalsFor } from "@/lib/money"

interface ReferenceValueProps {
  field: DocumentFieldDescriptor
  value: unknown
}

/** A 'reference' field's stored value is an id (or `{ entity, id }` for a multi-target one, see
 *  types.ts) — never the human label a reader actually wants. This is the read-only counterpart to
 *  field-renderers/reference-field.tsx's own resolve call, kept in its own component because it
 *  needs a hook (async) where every other kind below is a pure, synchronous formatting. */
function ReferenceValue({ field, value }: ReferenceValueProps) {
  const multi = isMultiTargetReference(field)
  const multiValue = multi ? (value as MultiTargetReferenceValue | undefined) : undefined
  const entity = multi ? multiValue?.entity : field.entity
  const id = multi ? multiValue?.id : (value as string | undefined)
  const { data: resolved, isLoading } = useReferenceResolve(entity, id)

  if (!id) return <span className="text-muted-foreground">—</span>
  if (isLoading) return <span className="text-muted-foreground">…</span>
  return <span>{resolved?.label ?? id}</span>
}

interface AttachmentValueProps {
  value: { fileRef?: unknown; fileName?: unknown; mime?: unknown }
}

/** The read-only counterpart to field-renderers/file-field.tsx's own editable control — a plain
 *  filename with a click-to-open link, fetched (and opened as a blob URL, same technique
 *  custom/received-invoice-download-button.tsx already uses) lazily, only on click: this component
 *  renders in lists/tables where preloading every row's bytes eagerly would be wasteful. */
function AttachmentValue({ value }: AttachmentValueProps) {
  const { t } = useTranslation()
  const fileRef = typeof value.fileRef === "string" ? value.fileRef : undefined
  const mime = typeof value.mime === "string" ? value.mime : undefined
  const fileName = typeof value.fileName === "string" ? value.fileName : undefined

  if (!fileRef || !mime) return <span className="text-muted-foreground">—</span>

  const handleOpen = async () => {
    try {
      const blob = await downloadAttachment(fileRef, mime)
      openBlob(blob)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("documents.list.fieldValue.attachmentError"))
    }
  }

  return (
    <button
      type="button"
      className="text-primary underline"
      onClick={(event) => {
        event.stopPropagation()
        void handleOpen()
      }}
    >
      {fileName ?? t("documents.list.fieldValue.attachmentOpen")}
    </button>
  )
}

interface DocumentFieldValueProps {
  field: DocumentFieldDescriptor
  value: unknown
  /** The row's full data — needed only by 'money' to resolve a `currencyField` sibling, mirroring
   *  what field-renderers/primitive-fields.tsx's MoneyField does for the editable version. */
  data?: Record<string, unknown>
}

/**
 * Read-only rendering of one field's VALUE, by KIND — the display counterpart to field-renderers/*
 * (which render an EDITABLE control for the same kind). Used wherever a value is shown rather than
 * edited: the document list's columns (document-list.tsx) and the detail page's own header
 * (document-detail.tsx) both go through this, so a kind is formatted exactly the same way in both
 * places.
 *
 * Never switches on a document TYPE, only on `field.kind`. An unrecognized kind still shows the raw
 * value rather than nothing — the same "never hide" discipline DocumentField's own fallback holds
 * for the editable form, just without the harsher "unsupported" styling: a display glitch here is
 * not the same severity as a form silently dropping a value the user's data actually has.
 */
export function DocumentFieldValue({ field, value, data }: DocumentFieldValueProps) {
  const { t } = useTranslation()

  if (isEmptyFieldValue(value)) {
    return <span className="text-muted-foreground">—</span>
  }

  switch (field.kind) {
    case "text": {
      const text = typeof value === "string" ? value : JSON.stringify(value)
      const suggested = field.suggestedValues?.find((entry) => entry.value === text)
      return <span>{suggested?.label ?? text}</span>
    }

    case "longText":
      return <span className="line-clamp-2 whitespace-pre-line">{String(value)}</span>

    case "number":
      return <span>{String(value)}</span>

    case "money": {
      const currency = field.currencyField
        ? (data?.[field.currencyField] as string | undefined)
        : field.currency
      const amount = typeof value === "number" ? value : Number(value)
      // The currency's own minor-unit count (0 for JPY, 3 for KWD), the same rule formatMinor and
      // short-list-widget.tsx apply. The stored value is a major-unit amount (MoneyField saves the
      // number as typed), so only the decimal count follows the currency; decimalsFor falls back to 2.
      const decimals = decimalsFor(currency ?? "")
      return (
        <span>
          {Number.isNaN(amount)
            ? String(value)
            : t("common.valueWithCurrency", { amount: amount.toFixed(decimals), currency: currency ?? "" })}
        </span>
      )
    }

    case "date": {
      const parsed = new Date(value as string)
      return <span>{Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleDateString()}</span>
    }

    case "boolean":
      return <span>{value ? t("documents.list.fieldValue.yes") : t("documents.list.fieldValue.no")}</span>

    case "select": {
      const option = field.options?.find((o) => o.value === value)
      return <span>{option?.label ?? String(value)}</span>
    }

    case "reference":
      return <ReferenceValue field={field} value={value} />

    case "array": {
      const rows = Array.isArray(value) ? (value as Record<string, unknown>[]) : []
      if (rows.length === 0) return <span className="text-muted-foreground">—</span>
      const subFields = field.fields ?? []
      return (
        <ul className="space-y-1">
          {rows.map((row, index) => (
            // Rows have no stable identity at this layer (that is exactly what 'rowSelection' — see
            // the next case — exists to add on top of an 'array'); position is all there is here.
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are structural, not identified
            <li key={index} className="text-sm">
              {subFields.map((sub, subIndex) => (
                <span key={sub.key} className="me-3 inline-flex items-center gap-1">
                  {subIndex > 0 && <span className="text-muted-foreground">·</span>}
                  <DocumentFieldValue field={sub} value={row[sub.key]} data={row} />
                </span>
              ))}
            </li>
          ))}
        </ul>
      )
    }

    case "rowSelection": {
      const count = Array.isArray(value) ? value.length : 0
      return <span>{t("documents.list.fieldValue.rowCount", { count })}</span>
    }

    case "file":
      return <AttachmentValue value={value as AttachmentValueProps["value"]} />

    default:
      return <span className="text-muted-foreground">{JSON.stringify(value)}</span>
  }
}

interface TitleFieldValuesProps {
  fields: DocumentFieldDescriptor[]
  data: Record<string, unknown>
}

/** A document's title fields joined by " · ": the list card's title and the detail page's header. */
export function TitleFieldValues({ fields, data }: TitleFieldValuesProps) {
  return (
    <>
      {fields.map((field, index) => (
        <span key={field.key}>
          {index > 0 && <span className="text-muted-foreground"> · </span>}
          <DocumentFieldValue field={field} value={data[field.key]} data={data} />
        </span>
      ))}
    </>
  )
}
