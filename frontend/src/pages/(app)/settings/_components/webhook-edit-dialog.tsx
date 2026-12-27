import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Form } from "@/components/ui/form"
import { usePatch } from "@/hooks/use-fetch"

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
  const { trigger, loading, lastError } = usePatch(`/api/webhooks/${webhook.id}`)
  const form = useWebhookForm({ url: webhook.url, type: webhook.type, events: webhook.events })

  const onSubmit = form.handleSubmit(async (values) => {
    if (await trigger(values)) {
      onSaved()
      onClose()
      return
    }
    const fallback = t("settings.webhooks.messages.updateError")
    toast.error(webhookSaveError(t, lastError.current, fallback))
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
              <Button type="submit" loading={loading} dataCy="webhook-edit-submit">
                {t("settings.webhooks.edit.save")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
