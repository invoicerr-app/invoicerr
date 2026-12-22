import { useTranslation } from "react-i18next"

import type { AmountBasis } from "@/components/widgets/types"
import { useIsSalesTax } from "@/hooks/use-is-sales-tax"
import { cn } from "@/lib/utils"

const BASIS_KEYS = {
  inclVat: { vat: "widgets.basis.inclVat", salesTax: "widgets.basis.inclSalesTax" },
  exclVat: { vat: "widgets.basis.exclVat", salesTax: "widgets.basis.exclSalesTax" },
} as const

interface CaptionProps {
  dataCy: string
  className?: string
}

/** "incl. VAT" / "excl. VAT" under a widget title or column header, in the reader's language, naming
 *  the tax as the company's country does. */
export function AmountBasisCaption({ basis, ...props }: CaptionProps & { basis?: AmountBasis }) {
  // A separate component, so a widget without a basis never asks for the company.
  return basis ? <Caption basis={basis} {...props} /> : null
}

function Caption({ basis, dataCy, className }: CaptionProps & { basis: AmountBasis }) {
  const { t } = useTranslation()
  const tax = useIsSalesTax() ? "salesTax" : "vat"
  return (
    <span
      className={cn(
        "block font-sans text-xs font-normal normal-case tracking-normal text-muted-foreground",
        className,
      )}
      data-cy={dataCy}
    >
      {t(BASIS_KEYS[basis === "inclVat" ? "inclVat" : "exclVat"][tax])}
    </span>
  )
}
