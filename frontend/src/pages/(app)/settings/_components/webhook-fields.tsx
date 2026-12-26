import { useFormContext } from "react-hook-form"
import { useTranslation } from "react-i18next"

import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { MultiSelect } from "@/components/ui/multi-select"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

import type { WebhookValues } from "./webhook-form"

export interface WebhookOptions {
  types: string[]
  events: string[]
}

interface WebhookFieldsProps {
  options: WebhookOptions | null
  /** Prefix of the `data-cy` of the URL input and the events picker. */
  dataCy: string
  /** Changing it remounts the events picker, which only reads its value on mount. */
  eventsKey?: number
  inDialog?: boolean
}

/** The URL, type and events of a webhook, shared by the create form and the edit dialog. */
export function WebhookFields({ options, dataCy, eventsKey, inDialog }: Readonly<WebhookFieldsProps>) {
  const { t } = useTranslation()
  const { control } = useFormContext<WebhookValues>()
  return (
    <>
      <FormField
        name="url"
        control={control}
        render={({ field }) => (
          <FormItem className="sm:col-span-2">
            <FormLabel>{t("settings.webhooks.create.url")}</FormLabel>
            <FormControl>
              <Input data-cy={`${dataCy}-url-input`} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        name="type"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("settings.webhooks.create.type")}</FormLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <FormControl>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {(options?.types || []).map((type) => (
                  <SelectItem key={type} value={type}>
                    {type}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        name="events"
        control={control}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("settings.webhooks.create.events")}</FormLabel>
            <FormControl>
              <MultiSelect
                data-cy={`${dataCy}-events-select`}
                key={eventsKey}
                defaultValue={field.value || []}
                options={(options?.events || []).map((event) => ({ label: event, value: event }))}
                onValueChange={field.onChange}
                modalPopover={inDialog}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  )
}
