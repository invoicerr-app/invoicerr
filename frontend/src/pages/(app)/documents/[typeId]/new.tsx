import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Navigate, useLocation, useNavigate, useParams } from "react-router"

import { DocumentCreateDialog } from "@/components/documents/document-create-dialog"
import { DocumentTypeIcon } from "@/components/documents/document-type-icon"
import { UnknownDocumentType } from "@/components/documents/document-load-state"
import { Skeleton } from "@/components/ui/skeleton"
import { useAvailableDocumentTypes, useDocumentType, useDocumentTypeSummary } from "@/hooks/queries"
import { usePageHeader } from "@/hooks/use-page-header"

/**
 * A new record of any type, as its own page: the form on the left, the document composing itself on
 * the right. A caller that wants the form pre-filled (a correction, a conversion) navigates here with
 * `state.initialData`; leaving the page goes back to the type's list.
 */
export default function NewDocumentPage() {
  const { t } = useTranslation()
  const { typeId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { data: descriptor, isLoading, error, refetch } = useDocumentType(typeId)
  const { data: available } = useAvailableDocumentTypes()
  // Read once: the seed belongs to the visit that brought it, not to later re-renders.
  const [initialData] = useState(
    () => (location.state as { initialData?: Record<string, unknown> } | null)?.initialData,
  )

  const summary = useDocumentTypeSummary(typeId)
  const label = descriptor?.label ?? summary?.label
  usePageHeader(
    label ? t("documents.form.newTitle", { label }) : "",
    <DocumentTypeIcon icon={descriptor?.icon ?? summary?.icon} />,
  )

  // A country with no document type at all: `/documents` says why, a form could never be saved.
  if (available?.types.length === 0) return <Navigate to="/documents" replace />

  if (isLoading) {
    return (
      <div className="page-content space-y-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    )
  }

  if (error || !descriptor) {
    return <UnknownDocumentType typeId={typeId} error={error} onRetry={() => void refetch()} />
  }

  return (
    <DocumentCreateDialog
      descriptor={descriptor}
      presentation="page"
      open
      onOpenChange={(open) => {
        if (!open) void navigate(`/documents/${descriptor.id}`)
      }}
      initialData={initialData}
    />
  )
}
