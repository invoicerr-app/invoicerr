import { useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"

import {
  acceptedOptionTotals,
  formatTotal,
  fromDerivedTotals,
  useDocumentOptionTotals,
  useDocumentTotals,
} from "@/components/documents/document-totals"
import { statedTotalAmount } from "@/components/documents/list-amount"
import type { DerivedDocumentTotals, DocumentTypeDescriptor } from "@/components/documents/types"
import { LtrValue } from "@/components/ui/ltr-value"

/** The live gross total, in the mono figures face - the one number a reader looks for first.
 *  Absent for a type with nothing to total (see useDocumentTotals), and - issue #373 ("quotes with
 *  options") - absent for a quote offering 2+ options: there is no single gross to headline until the
 *  client picks one, and the per-option totals card below is where each option's own total lives.
 *  Issue #479: once an option IS picked (`acceptedOption`), that option's own total is the headline.
 *  Issue #507: a linked credit note's headline is its `derivedTotals` (`DocumentInstance`'s own
 *  header), never the 0.00 its own empty lines sum to. */
export function HeadlineAmount({
  descriptor,
  acceptedOption,
  derivedTotals,
}: Readonly<{
  descriptor: DocumentTypeDescriptor
  acceptedOption?: string | null
  derivedTotals?: DerivedDocumentTotals | null
}>) {
  const { t } = useTranslation()
  const optionTotals = useDocumentOptionTotals(descriptor)
  const liveTotals = useDocumentTotals(descriptor)
  const totals = derivedTotals ? fromDerivedTotals(derivedTotals, t) : liveTotals
  const stated = statedTotalAmount(descriptor, useWatch())
  const computed = optionTotals ? acceptedOptionTotals(optionTotals, acceptedOption) : totals
  const headline = stated
    ? { grossMinor: stated.minor, currency: stated.currency }
    : computed && { grossMinor: computed.grossMinor, currency: computed.currency }
  if (!headline) return null
  return (
    <span className="amount text-lg text-foreground" data-cy="document-detail-amount">
      <LtrValue>{formatTotal(headline.grossMinor, headline.currency)}</LtrValue>
    </span>
  )
}
