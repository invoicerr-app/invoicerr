import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import { DocumentCardTitle } from "@/components/documents/document-card-title"
import { DocumentFieldValue } from "@/components/documents/field-value"
import { hasAnyValue, resolveListFields } from "@/components/documents/list-fields"
import type { DocumentInstance, DocumentTypeDescriptor } from "@/components/documents/types"

/**
 * A list row's heading, linking to the record. The end of a title is often what tells two rows apart
 * (a supplier's invoice number after the supplier's name), so a two-field title puts each field on its
 * own line, truncated on its own. Any other title wraps on two lines.
 */
export function DocumentRowTitle({
  descriptor,
  instance,
}: Readonly<{ descriptor: DocumentTypeDescriptor; instance: DocumentInstance }>) {
  const { t } = useTranslation()
  const titleFields = resolveListFields(descriptor, descriptor.listItem?.titleFields)
  const stacked = titleFields.length === 2 && hasAnyValue(titleFields, instance.data)
  return (
    <h3
      className="min-w-0 font-sans text-[15px] leading-snug font-semibold text-foreground"
      data-cy={`document-list-title-${instance.id}`}
    >
      {/* Clamped on the link itself, not on the heading: an inline link keeps the width of its full
          text, which left the clickable box outside the visible column, over the row grid. */}
      <Link
        to={`/documents/${descriptor.id}/${instance.id}`}
        className={`focus-ring rounded-sm outline-none hover:underline ${stacked ? "block" : "line-clamp-2 break-words"}`}
        title={t("documents.list.tooltips.open")}
        onClick={(event) => event.stopPropagation()}
        data-cy={`document-open-link-${instance.id}`}
      >
        {stacked ? (
          titleFields.map((field) => (
            <span key={field.key} className="block truncate">
              <DocumentFieldValue field={field} value={instance.data[field.key]} data={instance.data} />
            </span>
          ))
        ) : (
          <DocumentCardTitle descriptor={descriptor} instance={instance} />
        )}
      </Link>
    </h3>
  )
}
