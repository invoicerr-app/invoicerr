import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import { DocumentCardTitle } from "@/components/documents/document-card-title"
import type { DocumentInstance, DocumentTypeDescriptor } from "@/components/documents/types"

/**
 * A list row's heading, linking to the record. It wraps on two lines: the end of a title is often what
 * tells two rows apart (a supplier's invoice number after the supplier's name).
 */
export function DocumentRowTitle({
  descriptor,
  instance,
}: Readonly<{ descriptor: DocumentTypeDescriptor; instance: DocumentInstance }>) {
  const { t } = useTranslation()
  return (
    <h3
      className="min-w-0 font-sans text-[15px] leading-snug font-semibold text-foreground"
      data-cy={`document-list-title-${instance.id}`}
    >
      {/* Clamped on the link itself, not on the heading: an inline link keeps the width of its full
          text, which left the clickable box outside the visible column, over the row grid. */}
      <Link
        to={`/documents/${descriptor.id}/${instance.id}`}
        className="focus-ring line-clamp-2 rounded-sm break-words outline-none hover:underline"
        title={t("documents.list.tooltips.open")}
        onClick={(event) => event.stopPropagation()}
        data-cy={`document-open-link-${instance.id}`}
      >
        <DocumentCardTitle descriptor={descriptor} instance={instance} />
      </Link>
    </h3>
  )
}
