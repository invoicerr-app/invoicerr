import type { TFunction } from "i18next"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"

import { LtrValue } from "@/components/ui/ltr-value"
import { useCompany } from "@/hooks/queries"
import { interfaceLocale } from "@/lib/interface-locale"
import { decimalsFor, formatMinor, fromMinor } from "@/lib/money"

interface TaxBreakdownRowsProps {
  entries: { ratePercent: number; baseMinor: number; vatMinor: number }[]
  currency: string
}

/** `t` for the live totals calculator: its missing-rate warning names the tax of the company's country. */
export function useTotalsTranslate(): TFunction {
  const { t } = useTranslation()
  const { data: company } = useCompany()
  const isSalesTax = company?.taxSystemKind === "SALES_TAX"

  return useCallback(
    ((key: string, options?: Record<string, unknown>) =>
      t(
        isSalesTax && key === "documents.totals.warnings.noUsableVatRate"
          ? "documents.totals.warnings.noUsableSalesTaxRate"
          : key,
        options,
      )) as TFunction,
    [t, isSalesTax],
  )
}

/** One line per tax rate, naming the tax the way the company's country does. */
export function TaxBreakdownRows({ entries, currency }: Readonly<TaxBreakdownRowsProps>) {
  const { t } = useTranslation()
  const { data: company } = useCompany()
  const decimals = decimalsFor(currency)
  const labelKey =
    company?.taxSystemKind === "SALES_TAX" ? "documents.totals.salesTax" : "documents.totals.vat"

  return entries.map((entry) => (
    <div
      key={`vat-${entry.ratePercent}`}
      data-cy="document-totals-vat"
      className="flex justify-between gap-4 text-xs text-muted-foreground"
    >
      <dt>
        {t(labelKey, {
          rate: entry.ratePercent.toString(),
          base: fromMinor(entry.baseMinor, currency).toLocaleString(interfaceLocale(), {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          }),
        })}
      </dt>
      <dd className="amount">
        <LtrValue>{formatMinor(entry.vatMinor, currency)}</LtrValue>
      </dd>
    </div>
  ))
}
