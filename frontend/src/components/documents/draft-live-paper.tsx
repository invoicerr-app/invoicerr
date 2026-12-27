import { useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"

import { DocumentPaper } from "@/components/documents/document-paper"
import type { DocumentTypeDescriptor } from "@/components/documents/types"
import { useLinkedLines } from "@/components/documents/use-linked-lines"

/** The record as its client will see it, recomposed from the form on every change. Its own
 *  component, so a keystroke re-renders only the sheet. */
export function DraftLivePaper({
  descriptor,
  displayNumber,
}: Readonly<{
  descriptor: DocumentTypeDescriptor
  displayNumber?: string | null
}>) {
  const { t } = useTranslation()
  const values = useWatch() as Record<string, unknown>
  const linkedLines = useLinkedLines(descriptor, values)
  return (
    <section aria-label={t("documents.form.editor.previewLabel")} data-cy="document-detail-live-paper">
      <p className="mb-3 text-[14px] font-semibold text-ink-2">{t("documents.form.editor.previewLabel")}</p>
      <DocumentPaper
        descriptor={descriptor}
        data={values}
        displayNumber={displayNumber}
        linkedLines={linkedLines}
      />
    </section>
  )
}
