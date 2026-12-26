import { Trash2, Webhook as WebhookIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Form } from "@/components/ui/form"
import { authenticatedFetch, useGet, usePost } from "@/hooks/use-fetch"

import {
  SettingsFormFooter,
  SettingsList,
  SettingsListError,
  SettingsListRow,
  SettingsListSkeleton,
  SettingsPage,
  SettingsRowMenu,
  SettingsSection,
  useSavedFlash,
} from "@/components/settings-section"

import { WebhookEditDialog } from "./webhook-edit-dialog"
import { WebhookFields, type WebhookOptions } from "./webhook-fields"
import { useWebhookForm, webhookSaveError } from "./webhook-form"

interface Webhook {
  id: string
  url: string
  secret?: string
  type: string
  events: string[]
}

export default function WebhooksSettings() {
  const { t } = useTranslation()
  const {
    data: webhooks,
    loading: webhooksLoading,
    error: webhooksError,
    mutate,
  } = useGet<Webhook[]>("/api/webhooks")
  const { trigger: createWebhook, loading: creating, lastError } = usePost("/api/webhooks")
  const { data: options } = useGet<WebhookOptions>("/api/webhooks/options")
  const [saved, flash] = useSavedFlash()

  const [createdSecret, setCreatedSecret] = useState<string | null>(null)
  const [multiResetKey, setMultiResetKey] = useState(0)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Webhook | null>(null)

  useEffect(() => {
    if (options?.types && options.types.length) {
      // Not `reset`: the options can arrive after a first submit, whose messages must stay.
      form.setValue("type", options.types[0])
    }
  }, [options])

  const form = useWebhookForm({ url: "", type: options?.types?.[0] ?? "GENERIC", events: [] })

  const handleCreate = form.handleSubmit(async (values) => {
    const res = await createWebhook(values)
    if ((res as any)?.success) {
      const secret = (res as any).data?.secret
      if (secret) setCreatedSecret(secret)
      form.reset({ url: "", type: options?.types?.[0] ?? "GENERIC", events: [] })
      // force remount of MultiSelect so it picks up cleared value
      setMultiResetKey((k) => k + 1)
      flash()
      mutate()
    } else {
      const fallback = t("settings.webhooks.messages.createError", "Failed to create webhook")
      toast.error(webhookSaveError(t, lastError.current, fallback))
    }
  })

  const handleDelete = async (id: string) => {
    setDeletingId(id)
    try {
      const res = await authenticatedFetch(`/api/webhooks/${id}`, { method: "DELETE" })
      const json = res.ok ? await res.json() : null
      if (json && json.success) {
        mutate()
      } else {
        toast.error(t("settings.webhooks.messages.deleteError", "Failed to delete webhook"))
      }
    } catch {
      toast.error(t("settings.webhooks.messages.deleteError", "Failed to delete webhook"))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <SettingsPage title={t("settings.webhooks.title")} description={t("settings.webhooks.description")}>
      {createdSecret && (
        <SettingsSection
          tone="warning"
          title={t("settings.webhooks.createdSecretTitle")}
          dataCy="webhook-created-secret"
        >
          <div className="grid gap-2">
            <div className="break-all rounded-md bg-muted p-2 font-mono text-sm">{createdSecret}</div>
            <p className="text-xs text-muted-foreground">{t("settings.webhooks.createdSecretNotice")}</p>
          </div>
        </SettingsSection>
      )}

      <SettingsSection
        title={t("settings.webhooks.list.title")}
        aside={webhooks && webhooks.length > 0 && <Badge variant="secondary">{webhooks.length}</Badge>}
        dataCy="webhooks-list-section"
      >
        {!webhooks && webhooksError && !webhooksLoading ? (
          <SettingsListError onRetry={mutate} dataCy="webhooks-load-error" />
        ) : !webhooks ? (
          <SettingsListSkeleton rows={2} />
        ) : webhooks.length === 0 ? (
          <EmptyState
            icon={WebhookIcon}
            size="sm"
            title={t("settings.webhooks.list.empty")}
            data-cy="webhooks-empty"
          />
        ) : (
          <SettingsList>
            {webhooks.map((wh) => (
              <SettingsListRow
                key={wh.id}
                dataCy={`webhook-row-${wh.id}`}
                badge={<Badge variant="secondary">{wh.type}</Badge>}
                title={<span className="min-w-0 break-all font-mono text-sm">{wh.url}</span>}
                meta={
                  // One line per event rather than a comma-joined string: a webhook subscribed to a
                  // dozen events used to render as a single row the browser then truncated, so the
                  // tail of the list was simply unreadable.
                  wh.events.length === 0 ? (
                    <span className="text-destructive-soft-foreground">
                      {t("settings.webhooks.card.noEvents")}
                    </span>
                  ) : (
                    <>
                      <span>{t("settings.webhooks.card.events")}</span>
                      <ul className="mt-1 list-inside list-disc space-y-0.5">
                        {wh.events.map((event) => (
                          <li key={event} className="break-all">
                            {event}
                          </li>
                        ))}
                      </ul>
                    </>
                  )
                }
                primary={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditing(wh)}
                    dataCy={`webhook-edit-${wh.id}`}
                  >
                    {t("settings.webhooks.card.edit")}
                  </Button>
                }
                menu={
                  <SettingsRowMenu
                    dataCy={`webhook-menu-${wh.id}`}
                    items={[
                      {
                        label: t("settings.webhooks.card.delete"),
                        icon: Trash2,
                        destructive: true,
                        disabled: deletingId === wh.id,
                        dataCy: `webhook-delete-${wh.id}`,
                        onSelect: () => handleDelete(wh.id),
                      },
                    ]}
                  />
                }
              />
            ))}
          </SettingsList>
        )}
      </SettingsSection>

      <Form {...form}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            // createWebhook toasts its own failure and resolves null.
            void handleCreate()
          }}
        >
          <SettingsSection
            title={t("settings.webhooks.create.title")}
            description={t("settings.webhooks.create.description")}
            dataCy="webhook-create-section"
            contentClassName="grid gap-4 sm:grid-cols-2"
            footer={
              <SettingsFormFooter saved={saved}>
                <Button type="submit" loading={creating} dataCy="webhook-create-submit">
                  {t("settings.webhooks.create.button")}
                </Button>
              </SettingsFormFooter>
            }
          >
            <WebhookFields options={options} dataCy="webhook" eventsKey={multiResetKey} />
          </SettingsSection>
        </form>
      </Form>

      {editing && (
        <WebhookEditDialog
          webhook={editing}
          options={options}
          onClose={() => setEditing(null)}
          onSaved={mutate}
        />
      )}
    </SettingsPage>
  )
}
