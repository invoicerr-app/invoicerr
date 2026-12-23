import { useTranslation } from "react-i18next"

import { LtrValue } from "@/components/ui/ltr-value"
import { useIsSalesTax } from "@/hooks/use-is-sales-tax"
import { interfaceLocale } from "@/lib/interface-locale"
import { decimalsFor, formatMinor, fromMinor } from "@/lib/money"

interface TaxBreakdownRowsProps {
  entries: { ratePercent: number; baseMinor: number; vatMinor: number }[]
  currency: string
}

/** One line per tax rate, naming the tax the way the company's country does. */
export function TaxBreakdownRows({ entries, currency }: Readonly<TaxBreakdownRowsProps>) {
  const { t } = useTranslation()
  const isSalesTax = useIsSalesTax()
  const decimals = decimalsFor(currency)
  const labelKey = isSalesTax ? "documents.totals.salesTax" : "documents.totals.vat"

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
