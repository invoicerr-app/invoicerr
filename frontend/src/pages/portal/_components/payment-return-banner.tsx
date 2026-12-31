import { AlertTriangle, CheckCircle2, X, XCircle } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Alert, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

export type PaymentReturn = "success" | "cancelled" | "failed"

/** The return leg of the online-payment Pay redirect (`PayButton`'s own `successUrl`/`cancelUrl`):
 *  a persistent banner, never a toast: a client landing back from a NEW tab (the checkout never
 *  replaces this one, see `PayButton`'s own header) deserves a result they can still read a moment
 *  later, not one that already faded. Purely a UX courtesy: the query flag is NEVER trusted as proof
 *  of payment: only a verified webhook moves the balance (`PaymentSessionsService`'s own header),
 *  it only decides which banner to show and whether to ask for a fresh balance. `"failed"` is handled
 *  defensively (no provider this app wires today actually redirects back with it) so a future one
 *  lands on a real state instead of silently falling through.
 */
export function PaymentReturnBanner({ kind, onDismiss }: { kind: PaymentReturn; onDismiss: () => void }) {
  const { t } = useTranslation()
  const config: Record<
    PaymentReturn,
    { variant: "success" | "warning" | "destructive"; icon: typeof CheckCircle2; textKey: string }
  > = {
    success: { variant: "success", icon: CheckCircle2, textKey: "clientPortal.statement.payReturnSuccess" },
    cancelled: {
      variant: "warning",
      icon: AlertTriangle,
      textKey: "clientPortal.statement.payReturnCancelled",
    },
    failed: { variant: "destructive", icon: XCircle, textKey: "clientPortal.statement.payReturnFailed" },
  }
  const { variant, icon: Icon, textKey } = config[kind]

  return (
    <Alert variant={variant} data-cy="portal-payment-return-banner">
      <Icon />
      <AlertTitle>{t(textKey)}</AlertTitle>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onDismiss}
        aria-label={t("pwaInstall.dismiss")}
        className="absolute end-2 top-2 h-7 w-7"
      >
        <X className="h-4 w-4" />
      </Button>
    </Alert>
  )
}
