import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { DocumentInstance } from "@/components/documents/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ProseHelp } from "@/components/ui/prose-help"
import { useRunDocumentAction } from "@/hooks/queries"
import { apiErrorMessage } from "@/hooks/use-api-query"

interface InvoiceCancelConfirmationProps {
  instance: DocumentInstance
  routeId: string
  countryCode: string
  tookStock: boolean
  onBack: () => void
  onClose: () => void
}

export function InvoiceCancelConfirmation({
  instance,
  routeId,
  countryCode,
  tookStock,
  onBack,
  onClose,
}: InvoiceCancelConfirmationProps) {
  const { t } = useTranslation()
  const [restock, setRestock] = useState(true)
  // Its `invalidateKeys: [["documents"]]` is what makes the "Cancelled" badge appear the instant the
  // dialog closes.
  const cancelAction = useRunDocumentAction()

  const handleConfirmCancel = async () => {
    try {
      // `runAction` validates the FULL document payload on every action, so the invoice's own
      // unchanged data goes back with it.
      const result = await cancelAction.mutateAsync({
        typeId: "invoice",
        actionId: "cancel",
        documentId: instance.id,
        data: instance.data,
        params: tookStock ? { restock } : undefined,
      })
      toast.success(result.message ?? t("documents.form.messages.actionSuccess"))
      onClose()
    } catch (err) {
      // The backend's own named refusal (403 naming the country, 409 naming the status), verbatim.
      toast.error(apiErrorMessage(err, t("documents.form.messages.actionError")))
    }
  }

  return (
    <div className="space-y-4 min-w-0" data-cy="document-correction-confirm-cancel">
      <Alert variant="destructive" data-cy="document-correction-confirm-cancel-alert">
        <AlertTitle>{t("documents.correction.confirmCancel.title")}</AlertTitle>
        <AlertDescription>{t("documents.correction.confirmCancel.body")}</AlertDescription>
      </Alert>
      <ProseHelp
        title={t(`documents.correction.routes.${routeId}`, routeId)}
        dataCy="document-correction-confirm-cancel-label"
      >
        {t(`documents.correction.explanations.${countryCode}.${routeId}`, "")}
      </ProseHelp>
      {tookStock && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={restock}
            onCheckedChange={(checked) => setRestock(checked === true)}
            data-cy="document-correction-confirm-cancel-restock"
          />
          {t("documents.descriptors.invoice.actions.cancel.params.restock.label")}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={cancelAction.isPending}
          onClick={onBack}
          dataCy="document-correction-confirm-cancel-back"
        >
          {t("documents.correction.confirmCancel.back")}
        </Button>
        <Button
          type="button"
          variant="destructive"
          loading={cancelAction.isPending}
          onClick={handleConfirmCancel}
          dataCy="document-correction-confirm-cancel-confirm"
        >
          {t("documents.correction.confirmCancel.confirm")}
        </Button>
      </div>
    </div>
  )
}
