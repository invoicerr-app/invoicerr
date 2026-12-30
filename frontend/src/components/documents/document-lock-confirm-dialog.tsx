import { useTranslation } from "react-i18next"

import { ConfirmationDialog } from "@/components/confirmation-dialog"
import { actionAssignsNumber } from "@/components/documents/action-presentation"
import type { DocumentActionDescriptor, DocumentTypeDescriptor } from "@/components/documents/types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { useActionTransmissionPreview } from "@/hooks/queries/use-document-types"

interface DocumentLockConfirmDialogProps {
  descriptor: DocumentTypeDescriptor
  /** Undefined for a record never saved yet: there is nothing on file to preview. */
  documentId: string | undefined
  action: DocumentActionDescriptor
  status: string | undefined
  onCancel: () => void
  onConfirm: () => void
  loading: boolean
  dataCy: string
}

/**
 * The ONE confirmation shown before an action locks a record (`actionLocksDocument`), shared by the
 * list row, the detail page and the create dialog, so none of them can warn less than the others.
 * Never names "send" or any one type: it renders what the action runner already decided.
 *
 * Issue #581 - also asks whether this action will TRANSMIT the document, only once the dialog is
 * mounted. An action with no preview resolver answers `{ transmits: false }`. Never blocking: the
 * dialog renders at once and the transmission alert joins it when the preview resolves.
 */
export function DocumentLockConfirmDialog({
  descriptor,
  documentId,
  action,
  status,
  onCancel,
  onConfirm,
  loading,
  dataCy,
}: Readonly<DocumentLockConfirmDialogProps>) {
  const { t } = useTranslation()
  const { data: transmissionPreview } = useActionTransmissionPreview(
    descriptor.id,
    documentId,
    action.id,
    true,
  )
  return (
    <ConfirmationDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title={t("documents.form.lockConfirmation.title", { label: action.label })}
      description={t(
        actionAssignsNumber(descriptor, action, status)
          ? "documents.form.lockConfirmation.descriptionWithNumbering"
          : "documents.form.lockConfirmation.description",
        { label: action.label },
      )}
      extraContent={
        transmissionPreview?.transmits ? (
          <Alert variant="warning" data-cy="document-action-transmission-alert">
            <AlertDescription>
              {t("documents.form.lockConfirmation.transmits", {
                label: action.label,
                channel: transmissionPreview.channelLabel,
              })}
            </AlertDescription>
          </Alert>
        ) : undefined
      }
      confirmLabel={t("documents.form.lockConfirmation.confirm")}
      cancelLabel={t("documents.form.lockConfirmation.cancel")}
      onConfirm={onConfirm}
      loading={loading}
      dataCy={dataCy}
    />
  )
}
