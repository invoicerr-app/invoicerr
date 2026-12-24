import { useTranslation } from "react-i18next"

import { useIsSalesTax } from "@/hooks/use-is-sales-tax"

/** Under a list row's computed amount: says the figure includes the tax, named as the country does. */
export function RowAmountBasis({ dataCy }: Readonly<{ dataCy: string }>) {
  const { t } = useTranslation()
  const isSalesTax = useIsSalesTax()

  return (
    <span
      className="block font-sans text-xs font-normal text-muted-foreground max-sm:hidden"
      data-cy={dataCy}
    >
      {t(isSalesTax ? "documents.list.amountInclSalesTax" : "documents.list.amountInclVat")}
    </span>
  )
}
