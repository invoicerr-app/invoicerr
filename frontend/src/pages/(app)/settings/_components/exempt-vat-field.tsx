import { useFormContext } from "react-hook-form"
import { useTranslation } from "react-i18next"

import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Switch } from "@/components/ui/switch"
import { useCountryReadiness } from "@/hooks/use-country-readiness"

/**
 * The company's VAT exemption switch. A sales tax country has no VAT to be exempt from; a switch
 * already on stays visible there so that it can be turned off.
 */
export function ExemptVatField({ countryCode }: Readonly<{ countryCode: string | undefined }>) {
  const { t } = useTranslation()
  const { control, watch } = useFormContext()
  const taxSystemKind = useCountryReadiness(countryCode || undefined).data?.taxSystemKind

  if (taxSystemKind === "SALES_TAX" && watch("exemptVat") !== true) return null

  return (
    <FormField
      control={control}
      name="exemptVat"
      render={({ field }) => (
        <FormItem className="flex flex-col space-y-3">
          <FormLabel description={t("settings.company.form.exemptVat.description")}>
            {t("settings.company.form.exemptVat.label")}
          </FormLabel>
          <FormControl>
            <Switch
              checked={!!field.value}
              onCheckedChange={(val) => field.onChange(val)}
              data-cy="company-exemptvat-switch"
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
