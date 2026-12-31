import { useTranslation } from "react-i18next"

import type { DeclarationEntry } from "@/hooks/queries/use-declarations"
import { formatCalendarDate } from "@/lib/format"
import { formatMinor } from "@/lib/money"

/** Which payment a payment declaration is about. */
export default function PaymentLine({ payment }: Readonly<{ payment: DeclarationEntry["payment"] }>) {
  const { t } = useTranslation()
  if (!payment) return null
  return (
    <span className="block text-xs tabular-nums text-muted-foreground" data-cy="declaration-payment">
      {t("declarations.payment.line", {
        amount: formatMinor(payment.amountMinor, payment.currency),
        date: formatCalendarDate(payment.paidAt),
      })}
      {payment.cancelled && <span className="block">{t("declarations.payment.cancelled")}</span>}
    </span>
  )
}
