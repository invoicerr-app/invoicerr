import { zodResolver } from "@hookform/resolvers/zod"
import type { TFunction } from "i18next"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { z } from "zod"

import { COMPANY_BLOCKED_CODE, WEBHOOK_URL_REFUSED_CODE } from "@/lib/api-error-codes"

export interface WebhookValues {
  url: string
  type: string
  events: string[]
}

export function useWebhookForm(defaultValues: WebhookValues) {
  const { t } = useTranslation()
  const schema = z.object({
    url: z.string().trim().min(1, t("settings.webhooks.form.errors.url")),
    type: z.string(),
    events: z.array(z.string()).min(1, t("settings.webhooks.form.errors.events")),
  })
  return useForm<WebhookValues>({ resolver: zodResolver(schema), defaultValues })
}

/** What to tell the user after a refused save: the rule it broke when the server names one. */
export function webhookSaveError(
  t: TFunction,
  error: { code?: string; message: string } | null,
  fallback: string,
): string {
  if (error?.code === WEBHOOK_URL_REFUSED_CODE) return t("settings.webhooks.messages.urlRefused")
  if (error?.code === COMPANY_BLOCKED_CODE) return error.message
  return fallback
}
