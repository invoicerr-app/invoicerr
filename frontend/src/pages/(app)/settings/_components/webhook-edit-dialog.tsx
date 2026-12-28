import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Form } from "@/components/ui/form"
import { useUpdateWebhook } from "@/hooks/queries"
import { apiErrorCode } from "@/hooks/use-api-query"

import { WebhookFields, type WebhookOptions } from "./webhook-fields"
import { useWebhookForm, type WebhookValues, webhookSaveError } from "./webhook-form"

interface WebhookEditDialogProps {
  webhook: WebhookValues & { id: string }
  options: WebhookOptions | null
  onClose: () => void
  onSaved: () => void
}

export function WebhookEditDialog({ webhook, options, onClose, onSaved }: Readonly<WebhookEditDialogProps>) {
  const { t } = useTranslation()
  const { mutateAsync: updateWebhook, isPending } = useUpdateWebhook(webhook.id)
  const form = useWebhookForm({ url: webhook.url, type: webhook.type, events: webhook.events })

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await updateWebhook(values)
      onSaved()
      onClose()
    } catch (error) {
      const refusal = { code: apiErrorCode(error), message: (error as Error).message }
      toast.error(webhookSaveError(t, refusal, t("settings.webhooks.messages.updateError")))
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-cy="webhook-edit-dialog">
        <DialogHeader>
          <DialogTitle>{t("settings.webhooks.edit.title")}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form className="grid gap-4" onSubmit={onSubmit}>
            <WebhookFields options={options} dataCy="webhook-edit" inDialog />
            <DialogFooter className="sm:col-span-2">
              <Button type="submit" loading={isPending} dataCy="webhook-edit-submit">
                {t("settings.webhooks.edit.save")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
