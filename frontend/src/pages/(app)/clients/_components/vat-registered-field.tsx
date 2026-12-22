import type { FieldValues, UseFormReturn } from "react-hook-form"
import { useTranslation } from "react-i18next"

import { FormControl, FormField, FormItem, FormLabel } from "@/components/ui/form"
import { Switch } from "@/components/ui/switch"
import { useCompany } from "@/hooks/queries"

/** The "VAT registered" switch, offered only where the company's country has a VAT or GST (or where
 *  the country has no tax file to say otherwise). */
export function VatRegisteredField({ form }: Readonly<{ form: UseFormReturn<FieldValues> }>) {
  const { t } = useTranslation()
  const { data: company } = useCompany()

  // Nothing until the company is loaded, so the switch never shows up and then goes away.
  if (!company || ![undefined, "VAT", "GST"].includes(company.taxSystemKind)) return null

  return (
    <FormField
      control={form.control}
      name="vatRegistered"
      render={({ field }) => (
        <FormItem className="flex flex-row items-center justify-between rounded-lg border p-4 sm:col-span-2">
          <div className="space-y-0.5">
            <FormLabel description={t("clients.upsert.fields.vatRegistered.description")}>
              {t("clients.upsert.fields.vatRegistered.label")}
            </FormLabel>
          </div>
          <FormControl>
            <Switch
              checked={field.value !== false}
              onCheckedChange={(value) => field.onChange(value)}
              data-cy="client-vat-registered-switch"
            />
          </FormControl>
        </FormItem>
      )}
    />
  )
}
