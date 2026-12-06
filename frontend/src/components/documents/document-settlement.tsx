import { Check } from "lucide-react"
import { useTranslation } from "react-i18next"

import { useDocumentSettlement, usePaymentMethods } from "@/hooks/queries"
import { StatusMark } from "@/components/ui/status-mark"
import { statusPresentation } from "./status-presentation"
import { ProseHelp } from "@/components/ui/prose-help"
import { Skeleton } from "@/components/ui/skeleton"
import { todayCalendarDate } from "@/lib/calendar-date"
import { formatServerMessages } from "@/lib/server-message"
import { cn } from "@/lib/utils"
import type { ClientStatementDocumentRow } from "@/types"

import { SectionCard } from "./section-card"
import type { DocumentSettlement } from "./types"
import { formatMinor } from "@/lib/money"
import { formatDate } from "@/lib/format"

/**
 * The SOLDE — a PROJECTION derived from `computeSettlement` (backend) at read time, never a document
 * STATUS: an invoice fully paid stays "sent" in its declared lifecycle (descriptors/lifecycle.ts) —
 * see the backend's invoice.descriptor.ts for the full reasoning behind that choice. This file is
 * generic (nothing here names "invoice"): both components below are shown for ANY document type
 * whose descriptor declares a "record-payment"-shaped action — see their own callers
 * (document-list.tsx, document-form.tsx), which gate on `descriptor.actions` alone, the same way
 * `descriptor.numbering` already gates the number badge without naming a type either.
 *
 * Credit matching added CREDITS to the balance — a credit note is NOT a
 * payment (see the backend's compute-settlement.ts header), so the section below renders them as a
 * THIRD block of their own, never merged into the "Payments" list: `paidMinor` and `creditedMinor`
 * stay two separate numbers, and the payments/credits LISTS stay two separate lists, all the way from
 * `computeSettlement` to this screen.
 */

type SettlementStatus = "settled" | "partiallyPaid" | "late" | "unpaid"

interface SettlementBadgeInfo {
  /** The last segment of `labelKey`: what `statusPresentation` and `data-settlement` read. */
  status: SettlementStatus
  labelKey: `documents.settlement.badge.${SettlementStatus}`
}

/** Same rule as the backend's overdue filter: a due date strictly before `today`, both compared as
 *  bare "YYYY-MM-DD" calendar days, never as instants, so a record is not late on its due day in
 *  any timezone. */
export function isPastDue(dueDate: unknown, today: string): boolean {
  if (typeof dueDate !== "string" || dueDate === "") return false
  return dueDate.slice(0, 10) < today
}

/**
 * Pure: which status/label a balance renders as - extracted so the list badge and the section's own
 * badge always agree, and so it's testable without mounting anything.
 *
 * ONE terminal state, "Settled", regardless of how the balance got to zero (paid, credited, or a mix
 * of both) — NOT a "Paid"/"Overpaid"/"Credited" trio: a fully credited invoice showing "Paid" would
 * be FALSE (nothing was paid), and a fourth "Credited" state was deliberately rejected too many
 * states make a badge harder to read at a glance, not easier. The section's own three blocks below
 * (paid / credited / outstanding) are where a reader sees HOW it got there; the badge only ever
 * answers "does this still owe anything". Renamed from the earlier "Paid" label for the exact same
 * reason — same terminal condition (`settled`), a more honest name for it.
 */
export function settlementBadgeInfo(
  settlement: DocumentSettlement,
  due?: { dueDate?: unknown; today: string },
): SettlementBadgeInfo {
  if (settlement.settled) {
    return { status: "settled", labelKey: "documents.settlement.badge.settled" }
  }
  if (settlement.paidMinor > 0 || settlement.creditedMinor > 0) {
    return { status: "partiallyPaid", labelKey: "documents.settlement.badge.partiallyPaid" }
  }
  // A partly paid record keeps its "Partially paid" mark; the amounts beside it say what is left.
  if (due && isPastDue(due.dueDate, due.today)) {
    return { status: "late", labelKey: "documents.settlement.badge.late" }
  }
  return { status: "unpaid", labelKey: "documents.settlement.badge.unpaid" }
}

/**
 * The synthetic settlement a client-statement row stands for - shared by the staff statement
 * (clients/_components/client-statement.tsx) and the client portal (pages/portal/index.tsx) so both
 * badge a row exactly like that document's own settlement section would. `creditedMinor` is always 0:
 * the row's own amount already has any credit netted in (see the backend's
 * settlement/client-statement.ts header).
 */
export function statementRowSettlement(row: ClientStatementDocumentRow): DocumentSettlement {
  return {
    totalGrossMinor: row.amountMinor,
    paidMinor: row.paidMinor,
    creditedMinor: 0,
    outstandingMinor: row.outstandingMinor,
    excessMinor: 0,
    settled: row.settled,
  }
}

interface DocumentSettlementBadgeProps {
  typeId: string
  documentId: string
  className?: string
  /** Distinguishes multiple badges rendered at once (the document list, one per row) — appended to
   *  the base `data-cy` so each row's badge is independently selectable, the same convention
   *  document-list.tsx's own `document-number-${instance.id}` already uses. */
  dataCySuffix?: string
  /** The record's own due date, so a balance still owed after it reads as late. */
  dueDate?: unknown
}

/** A small, standalone badge — used both in the document list (one per row) and inside the
 *  settlement section below (so the section's own heading carries the same tone/label the list
 *  already showed, never a second, possibly-drifting computation of the same fact). */
export function DocumentSettlementBadge({
  typeId,
  documentId,
  className,
  dataCySuffix,
  dueDate,
}: DocumentSettlementBadgeProps) {
  const { t } = useTranslation()
  const { data } = useDocumentSettlement(typeId, documentId)
  if (!data) return null

  const { status, labelKey } = settlementBadgeInfo(data.settlement, { dueDate, today: todayCalendarDate() })
  return (
    <StatusMark
      {...statusPresentation(status)}
      className={className}
      data-settlement={status}
      data-cy={dataCySuffix ? `document-settlement-badge-${dataCySuffix}` : "document-settlement-badge"}
    >
      {t(labelKey)}
    </StatusMark>
  )
}

/** Whether the record's balance is settled. False until the balance has loaded, so the action stays
 *  offered rather than vanishing on a slow or failed read. */
export function useBalanceSettled(typeId: string, documentId: string | undefined, enabled: boolean): boolean {
  const { data } = useDocumentSettlement(typeId, enabled ? documentId : undefined)
  return data?.settlement.settled === true
}

/** Stands in the primary action slot once nothing is left to record, in the settled badge's tone. */
export function SettledMark({ dataCy, className }: Readonly<{ dataCy: string; className?: string }>) {
  const { t } = useTranslation()
  const label = t("documents.settlement.badge.settled")
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center text-success-foreground",
        className,
      )}
      data-cy={dataCy}
    >
      <Check className="size-4" strokeWidth={2.5} aria-hidden="true" />
    </span>
  )
}

interface DocumentSettlementSectionProps {
  typeId: string
  documentId: string
  dueDate?: unknown
}

/**
 * The settlement section on the document detail page — THREE blocks, never mixed:
 *  1. the badge + the balance itself (paid / credited / outstanding / excess);
 *  2. the PAYMENTS recorded so far;
 *  3. the CREDIT NOTES correcting this document (credit matching).
 * Does NOT render the "record-payment" button itself — that is the descriptor's own action, already
 * offered generically by the page's action header (the mechanism this section relies on: the
 * declared params are enough for that existing screen, nothing bespoke needed here). It does not
 * render a "send" button for a credit note either, for the identical reason.
 */
export function DocumentSettlementSection({ typeId, documentId, dueDate }: DocumentSettlementSectionProps) {
  const { t } = useTranslation()
  const { data, isLoading } = useDocumentSettlement(typeId, documentId)
  // A payment's own `method` (e.g. "bank_transfer") is a `payment-methods/built-in.ts` id, not a
  // label — resolved here against the SAME registry the payment-methods screen itself reads, so the
  // two never disagree about what a method is called. Falls back to the raw id (never blank, never a
  // crash) for a LEGACY value the registry never registered ("card"/"other" — see that module's own
  // built-in.ts header) — an old payment still renders exactly what was recorded.
  const { data: paymentMethods } = usePaymentMethods()
  const methodLabel = (methodId: string): string =>
    paymentMethods?.find((method) => method.id === methodId)?.label ?? methodId

  if (isLoading) {
    return (
      <div className="space-y-2" data-cy="document-settlement-section">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-16 w-full" />
      </div>
    )
  }
  if (!data) return null

  const currency = data.totals.currency ?? ""
  const { settlement, payments, credits, warnings } = data

  return (
    <SectionCard
      title={t("documents.settlement.title")}
      aside={<DocumentSettlementBadge typeId={typeId} documentId={documentId} dueDate={dueDate} />}
      dataCy="document-settlement-section"
    >
      <div className="space-y-4">
        {/* Block 1: the balance itself. */}
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div data-cy="document-settlement-paid">
            <dt className="text-muted-foreground">{t("documents.settlement.paid")}</dt>
            <dd className="amount font-medium">{formatMinor(settlement.paidMinor, currency)}</dd>
          </div>
          {settlement.creditedMinor > 0 && (
            <div data-cy="document-settlement-credited">
              <dt className="text-muted-foreground">{t("documents.settlement.credited")}</dt>
              <dd className="amount font-medium">{formatMinor(settlement.creditedMinor, currency)}</dd>
            </div>
          )}
          <div data-cy="document-settlement-outstanding">
            <dt className="text-muted-foreground">{t("documents.settlement.outstanding")}</dt>
            <dd className="amount font-medium">{formatMinor(settlement.outstandingMinor, currency)}</dd>
          </div>
          {settlement.excessMinor > 0 && (
            <div data-cy="document-settlement-excess">
              <dt className="text-muted-foreground">{t("documents.settlement.excess")}</dt>
              <dd className="amount font-medium">{formatMinor(settlement.excessMinor, currency)}</dd>
            </div>
          )}
        </dl>

        {/* Block 2: payments — never mixed with credits below. */}
        <div className="space-y-2">
          <h5 className="text-sm font-semibold text-foreground">{t("documents.settlement.paymentsTitle")}</h5>
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-cy="document-settlement-empty">
              {t("documents.settlement.empty")}
            </p>
          ) : (
            <ul className="divide-y" data-cy="document-settlement-payments-list">
              {payments.map((payment) => (
                <li
                  key={payment.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  data-cy={`document-settlement-payment-${payment.id}`}
                >
                  <span className="text-muted-foreground">
                    {formatDate(payment.paidAt)}
                  </span>
                  <span className="flex flex-col items-end">
                    <span className="amount font-medium">
                      {formatMinor(payment.amountMinor, payment.currency)}
                    </span>
                    {/* "jamais silencieux": a payment recorded in a currency other
                      than the document's own is CONVERTED (never refused any more), and the pinned,
                      dated rate that conversion used is shown here, verbatim — the same "never a
                      converted amount without its proof" discipline the dashboard's own consolidated
                      widgets already hold (contributions/currency-consolidation.ts). Absent whenever
                      `conversionRate` is null — a same-currency payment was never converted, nothing
                      to disclose. */}
                    {payment.conversionRate != null && (
                      <span
                        className="text-xs text-muted-foreground"
                        data-cy={`document-settlement-payment-${payment.id}-conversion`}
                      >
                        {t("documents.settlement.convertedNote", {
                          converted: formatMinor(payment.documentAmountMinor, currency),
                          from: payment.currency,
                          to: currency,
                          rate: payment.conversionRate,
                          date: payment.conversionRateAsOf
                            ? new Date(payment.conversionRateAsOf).toISOString().slice(0, 10)
                            : "",
                        })}
                      </span>
                    )}
                  </span>
                  {payment.method && (
                    <span className="text-muted-foreground">{methodLabel(payment.method)}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Block 3: credit notes — a DIFFERENT list, a DIFFERENT kind of fact (a withdrawal from the
          claim, not cash received — see compute-settlement.ts's own header). Only rendered at all
          once this document type actually HAS a notion of credits (documents.service.ts's
          `resolveCreditsForDocument` returns `credits: []` for every type but "invoice" today) —
          hiding the whole block rather than showing a permanently-empty one for a type that can never
          have credits, the same "no dashboard for a type that would show empty nearly always" choice
          credit-note-contributions.ts already makes for ITS OWN dashboard presence. */}
        {credits.length > 0 || warnings.length > 0 ? (
          <div className="space-y-2">
            <h5 className="text-sm font-semibold text-foreground">
              {t("documents.settlement.creditsTitle")}
            </h5>
            {credits.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-cy="document-settlement-credits-empty">
                {t("documents.settlement.creditsEmpty")}
              </p>
            ) : (
              <ul className="divide-y" data-cy="document-settlement-credits-list">
                {credits.map((credit) => (
                  <li
                    key={credit.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                    data-cy={`document-settlement-credit-${credit.id}`}
                  >
                    {/* The credit note's own displayNumber IS the visual link back to it — the same
                      identifier the credit-note list itself would show for this same record. Falls
                      back to the raw id (never blank) for one issued before this type declares
                      `numbering` — the same fallback credit-note-contributions.ts's own
                      `resolveInvoiceLabel` already uses for the identical "no number yet" case. */}
                    <span className="font-medium">{credit.displayNumber ?? credit.id}</span>
                    <span className="amount font-medium">
                      {formatMinor(credit.amountMinor, credit.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {warnings.length > 0 && (
              <ProseHelp
                tone="warning"
                title={t("documents.settlement.warningsTitle")}
                dataCy="document-settlement-warnings"
              >
                {formatServerMessages(t, warnings)}
              </ProseHelp>
            )}
          </div>
        ) : null}
      </div>
    </SectionCard>
  )
}
