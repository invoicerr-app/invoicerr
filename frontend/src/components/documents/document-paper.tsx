import type React from "react"
import { useContext, useMemo } from "react"
import { useTranslation } from "react-i18next"

import { DocumentFieldValue } from "@/components/documents/field-value"
import {
  type DocumentOptionTotals,
  computeDocumentOptionTotals,
  computeDocumentTotals,
  formatTotal,
  fromDerivedTotals,
} from "@/components/documents/document-totals"
import { hasAnyValue, isEmptyFieldValue, resolveListFields } from "@/components/documents/list-fields"
import { formatUnitPrice, LineRoundingContext } from "@/components/documents/line-rounding"
import { paperLineGroups } from "@/components/documents/paper-line-groups"
import type { ClientDocumentTotals } from "@/components/documents/totals-calculator"
import { findLineArrayFields } from "@/components/documents/totals-shape"
import type { DocumentInstance, DocumentTypeDescriptor } from "@/components/documents/types"
import type { LinkedLines } from "@/components/documents/use-linked-lines"
import { LtrValue } from "@/components/ui/ltr-value"
import { useCompany } from "@/hooks/queries"
import { useIsSalesTax } from "@/hooks/use-is-sales-tax"
import { countryName } from "@/lib/display-names"
import type { Company } from "@/types"

interface DocumentPaperProps {
  descriptor: DocumentTypeDescriptor
  data: Record<string, unknown>
  displayNumber?: string | null
  derivedTotals?: DocumentInstance["derivedTotals"]
  /** Replaces the sheet's own totals block, for a caller that already shows live totals. */
  totals?: React.ReactNode
  /** Where the lines and their totals come from, when not from `data` (see useLinkedLines). */
  linkedLines?: LinkedLines | null
}

/**
 * An issued record as a flat sheet: the type and number, the seller, who it is for, the lines and
 * the totals, read from the SAVED data. Generic: every part comes from the descriptor (its list
 * fields, its line array, its money and number subfields), never from a document type's name. The
 * PDF stays the legal artefact; this is the reading view.
 */
export function DocumentPaper({
  descriptor,
  data,
  displayNumber,
  derivedTotals,
  totals: totalsSlot,
  linkedLines,
}: DocumentPaperProps) {
  const { t } = useTranslation()
  const { data: company } = useCompany()

  const titleFields = resolveListFields(descriptor, descriptor.listItem?.titleFields)
  const secondaryFields = resolveListFields(descriptor, descriptor.listItem?.secondaryFields).filter(
    (field) => !isEmptyFieldValue(data[field.key]),
  )
  const lineDescriptor = linkedLines?.descriptor ?? descriptor
  const lineData = linkedLines?.data ?? data
  const lineField = findLineArrayFields(lineDescriptor)[0]
  const rows =
    lineField && Array.isArray(lineData[lineField.key])
      ? (lineData[lineField.key] as Record<string, unknown>[])
      : []
  const describe =
    lineField?.fields?.find((field) => field.key === "description") ??
    lineField?.fields?.find((field) => field.kind === "text" || field.kind === "longText")
  const quantity = lineField?.fields?.find(
    (field) => field.kind === "number" && !field.key.toLowerCase().includes("discount"),
  )
  const unitPrice = lineField?.fields?.find((field) => field.kind === "money")

  const isSalesTax = useIsSalesTax()
  const recordRoundedFirst = useContext(LineRoundingContext)
  const priceRoundedFirst = linkedLines?.priceRoundedFirst ?? recordRoundedFirst
  const totals = useMemo(() => {
    if (linkedLines) {
      return computeDocumentTotals(
        linkedLines.descriptor,
        linkedLines.data,
        t,
        company?.exemptVat,
        isSalesTax,
        { priceRoundedFirst },
      )
    }
    return derivedTotals
      ? fromDerivedTotals(derivedTotals, t)
      : computeDocumentTotals(descriptor, data, undefined, undefined, undefined, { priceRoundedFirst })
  }, [descriptor, data, derivedTotals, linkedLines, t, company?.exemptVat, isSalesTax, priceRoundedFirst])
  const currency = totals?.currency || ""
  // A quote with 2+ options is never summed across them: one group, and one total, per option.
  const optionTotals: DocumentOptionTotals[] | null = useMemo(
    () =>
      computeDocumentOptionTotals(descriptor, data, t, company?.exemptVat, undefined, { priceRoundedFirst }),
    [descriptor, data, t, company?.exemptVat, priceRoundedFirst],
  )
  const groups = paperLineGroups(rows, optionTotals)
  const hasCommonGroup = groups.some((group) => group.isCommon)

  return (
    <article
      className="paper-sheet px-6 py-8 text-sm sm:px-12 sm:py-12"
      aria-label={t("documents.paper.ariaLabel", { label: descriptor.label })}
      data-cy="document-paper"
    >
      <header className="flex flex-col justify-between gap-6 sm:flex-row">
        <div>
          <p className="font-heading text-[32px] leading-none">{descriptor.label}</p>
          {displayNumber && <p className="mt-2 tabular-nums text-muted-foreground">{displayNumber}</p>}
        </div>
        {company && (
          <div className="text-muted-foreground sm:text-end">
            <p className="font-semibold text-foreground">{company.name}</p>
            <SellerAddress company={company} />
          </div>
        )}
      </header>

      <div className="mt-10 grid gap-6 sm:grid-cols-2">
        {hasAnyValue(titleFields, data) && (
          <div>
            <p className="text-xs text-muted-foreground">{t("documents.paper.for")}</p>
            <p className="mt-1 font-semibold">
              {titleFields.map((field) => (
                <span key={field.key} className="block">
                  <DocumentFieldValue field={field} value={data[field.key]} data={data} />
                </span>
              ))}
            </p>
          </div>
        )}
        {secondaryFields.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 sm:justify-self-end">
            {secondaryFields.map((field) => (
              <div key={field.key} className="contents">
                <dt className="text-muted-foreground">{field.label}</dt>
                <dd className="tabular-nums">
                  <DocumentFieldValue field={field} value={data[field.key]} data={data} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {rows.length > 0 && (
        <table className="mt-10 w-full border-collapse">
          <thead className="sr-only">
            <tr>
              <th scope="col">{describe?.label}</th>
              <th scope="col">{t("documents.paper.amount")}</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.key} className="border-t" data-cy="document-paper-group">
              {(group.option || group.isCommon) && (
                <tr>
                  <th scope="rowgroup" colSpan={2} className="pt-5 pb-1 text-start font-semibold">
                    {group.option ?? t("documents.totals.commonToAllOptions")}
                  </th>
                </tr>
              )}
              {group.lines.map(({ row, index }) => {
                const net = totals?.lines.find((line) => line.index === index)?.netMinor
                return (
                  <tr key={index} className="border-b align-top">
                    <td className="py-3 pe-4">
                      <p>{describe ? String(row[describe.key] ?? "") : ""}</p>
                      {quantity && unitPrice && (
                        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          {String(row[quantity.key] ?? 1)} ×{" "}
                          <LtrValue>
                            {formatUnitPrice(
                              Number(row[unitPrice.key] ?? 0),
                              currency || "\u2014",
                              priceRoundedFirst,
                            )}
                          </LtrValue>
                        </p>
                      )}
                    </td>
                    <td className="amount py-3 text-end whitespace-nowrap">
                      {net !== undefined && <LtrValue>{formatTotal(net, currency)}</LtrValue>}
                    </td>
                  </tr>
                )
              })}
              {group.totals && !totalsSlot && (
                <tr>
                  <td colSpan={2}>
                    <PaperTotals totals={group.totals} includesCommon={hasCommonGroup} />
                  </td>
                </tr>
              )}
            </tbody>
          ))}
        </table>
      )}

      {totalsSlot && <div className="ms-auto mt-6 w-full max-w-xs">{totalsSlot}</div>}
      {!totalsSlot && !optionTotals && totals && <PaperTotals totals={totals} />}
    </article>
  )
}

/** The same lines and locality order as the PDF's `renderPartyAddress`. */
function SellerAddress({ company }: { company: Company }) {
  const { i18n } = useTranslation()
  const { address, addressLine2, postalCode, city, state, countryCode } = company
  const locality = state
    ? [[city, state].filter(Boolean).join(", "), postalCode].filter(Boolean).join(" ")
    : [postalCode, city].filter(Boolean).join(" ")
  const country = countryName(i18n.language, countryCode ?? undefined) || company.country

  return Object.entries({ address, addressLine2, locality, country })
    .filter(([, line]) => line)
    .map(([part, line]) => <p key={part}>{line}</p>)
}

/** Net, VAT breakdown and gross, for the whole sheet or for one option of a quote. */
function PaperTotals({ totals, includesCommon }: { totals: ClientDocumentTotals; includesCommon?: boolean }) {
  const { t } = useTranslation()
  const isSalesTax = useIsSalesTax()
  const currency = totals.currency || ""
  return (
    <dl className="ms-auto mt-6 w-full max-w-xs space-y-1.5">
      {totals.showVat && (
        <div className="flex justify-between gap-4 text-muted-foreground">
          <dt>{t("documents.totals.net")}</dt>
          <dd className="amount">
            <LtrValue>{formatTotal(totals.netMinor, currency)}</LtrValue>
          </dd>
        </div>
      )}
      {totals.showVat &&
        totals.vatBreakdown.map((entry) => (
          <div key={entry.ratePercent} className="flex justify-between gap-4 text-muted-foreground">
            <dt>
              {t(isSalesTax ? "documents.paper.salesTaxAt" : "documents.paper.vatAt", {
                rate: entry.ratePercent,
              })}
            </dt>
            <dd className="amount">
              <LtrValue>{formatTotal(entry.vatMinor, currency)}</LtrValue>
            </dd>
          </div>
        ))}
      <div className="flex items-baseline justify-between gap-4 border-t border-b-[3px] border-double border-b-foreground/70 pt-2 pb-2">
        <dt className="font-semibold">
          {t(includesCommon ? "documents.totals.grossIncludingCommon" : "documents.totals.gross")}
        </dt>
        <dd className="amount text-2xl" data-cy="document-paper-gross">
          <LtrValue>{formatTotal(totals.grossMinor, currency)}</LtrValue>
        </dd>
      </div>
    </dl>
  )
}
