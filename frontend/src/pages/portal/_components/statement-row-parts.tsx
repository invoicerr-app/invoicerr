import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { settlementBadgeInfo, statementRowSettlement } from "@/components/documents/document-settlement"
import { statusPresentation } from "@/components/documents/status-presentation"
import { Button } from "@/components/ui/button"
import { StatusMark } from "@/components/ui/status-mark"
import { useCreatePortalCheckoutSession } from "@/hooks/queries"
import { todayCalendarDate } from "@/lib/calendar-date"
import type { ClientStatementDocumentRow } from "@/types"

export function StatementRowBadge({ row }: Readonly<{ row: ClientStatementDocumentRow }>) {
  const { t } = useTranslation()
  // A credit note is never "paid" or "outstanding": it names itself instead of a payment status.
  if (row.typeId === "credit-note") {
    return (
      <span className="text-xs text-muted-foreground" data-cy={`portal-document-credit-note-${row.id}`}>
        {t("clientPortal.statement.creditNote")}
      </span>
    )
  }
  const { status, labelKey } = settlementBadgeInfo(statementRowSettlement(row), {
    dueDate: row.dueDate,
    today: todayCalendarDate(),
  })
  return (
    <StatusMark {...statusPresentation(status)} data-cy={`portal-document-status-${row.id}`}>
      {t(labelKey)}
    </StatusMark>
  )
}

/**
 * The online-payment Pay link - this row's OWN primary action (the page carries no other filled
 * button anywhere, so this never competes with a second one). Shown only when the server says online
 * payment is available for this client, for an invoice
 * (`row.typeId === "invoice"`, never a quote or a credit note) still carrying an outstanding balance.
 * Opens the provider's own hosted checkout page in a NEW TAB (`window.open`) rather than a full-page
 * redirect: a client who abandons or fails the payment keeps their portal session and the rest of
 * their document list intact in the original tab, instead of having to re-open the emailed portal
 * link from scratch. The balance itself never moves here either way: only a verified webhook does that
 * (see the backend's own `PaymentSessionsService` header) - `successUrl`/`cancelUrl` (the NEW tab's own
 * eventual destination) bring that tab back to `/portal`, where the page's `PaymentReturnBanner` asks the
 * SAME source of truth (`GET .../statement`) for the up-to-date balance, never trusting the redirect
 * itself as a signal.
 */
export function PayButton({
  row,
  available,
}: Readonly<{ row: ClientStatementDocumentRow; available: boolean }>) {
  const { t } = useTranslation()
  const createSession = useCreatePortalCheckoutSession()

  if (!available || row.typeId !== "invoice" || row.outstandingMinor <= 0) return null

  const handlePay = () => {
    createSession.mutate(
      { invoiceId: row.id },
      {
        onSuccess: (data) => {
          window.open(data.checkoutUrl, "_blank", "noopener,noreferrer")
        },
        // The server's message is written for the company, never for its client.
        onError: () => toast.error(t("clientPortal.statement.payError")),
      },
    )
  }

  return (
    <Button
      type="button"
      // Not `default`: this button repeats once per outstanding invoice row, and "Accept" below
      // repeats once per pending quote row - several can be on screen together, and the page itself
      // has no other single primary to defer to (see document-list.tsx's own comment on the same
      // per-row-vs-page-primary trade-off).
      variant="secondary"
      size="sm"
      loading={createSession.isPending}
      onClick={handlePay}
      dataCy={`portal-pay-button-${row.id}`}
    >
      {t("clientPortal.statement.pay")}
    </Button>
  )
}
