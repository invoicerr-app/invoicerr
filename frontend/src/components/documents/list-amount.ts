import {
  acceptedOptionTotals,
  computeDocumentOptionTotals,
  computeDocumentTotals,
} from "@/components/documents/document-totals"
import { toMinor } from "@/lib/money"
import { extractCurrency } from "@/components/documents/totals-shape"
import type {
  DerivedDocumentTotals,
  DocumentInstance,
  DocumentTypeDescriptor,
} from "@/components/documents/types"

export interface RowAmount {
  minor: number
  currency: string
  /** The top-level field the figure was read from, when it was one — so the list's secondary line
   *  can skip repeating it. Undefined when the figure was summed from line rows. */
  fieldKey?: string
}

/**
 * The one figure a list row shows for a saved record — "what is this worth", right-aligned in the
 * mono face. A total the record states itself (`statedTotalField`) wins; otherwise two generic
 * sources, never a per-type rule:
 *  1. a type with line rows (invoice, quote, credit note, purchase order…) gets the gross total of
 *     those lines, through the exact same arithmetic the detail page's totals card uses;
 *  2. otherwise the first top-level `money` field that carries a value (an expense's `amount`), in
 *     its own declared currency.
 * Null when neither applies - the row simply shows no amount, it never invents one. Also null -  * issue #373 ("quotes with options") - for a quote offering 2+ options: summing every option's
 * lines together would be exactly the meaningless total this issue exists to stop printing, so the
 * row shows no amount at all rather than a wrong one (the same "never invents one" contract this
 * function already holds for every other gap). Issue #479: once an option is accepted
 * (`acceptedOption`, by signature or manual acceptance), the row shows THAT option's own total again.
 * Issue #507: `derivedTotals` (a LINKED credit note's, computed by the backend from the invoice it
 * corrects - see `DocumentInstance.derivedTotals`) wins over both sources above, since the row's own
 * `lines` are empty by construction and would read 0.00.
 */
export function resolveRowAmount(
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
  acceptedOption?: string | null,
  derivedTotals?: DerivedDocumentTotals | null,
  priceRoundedFirst?: boolean,
): RowAmount | null {
  if (derivedTotals?.currency) return { minor: derivedTotals.grossMinor, currency: derivedTotals.currency }

  const stated = statedTotalAmount(descriptor, data)
  if (stated) return stated

  const optionTotals = computeDocumentOptionTotals(descriptor, data, undefined, undefined, undefined, {
    priceRoundedFirst,
  })
  if (optionTotals) {
    const accepted = acceptedOptionTotals(optionTotals, acceptedOption)
    return accepted?.currency ? { minor: accepted.grossMinor, currency: accepted.currency } : null
  }

  const totals = computeDocumentTotals(descriptor, data, undefined, undefined, undefined, {
    priceRoundedFirst,
  })
  if (totals && totals.currency) {
    return { minor: totals.grossMinor, currency: totals.currency }
  }

  return firstMoneyFieldAmount(descriptor, data)
}

/** `resolveRowAmount` for a saved record, from everything the record says about its own figure. */
export function resolveInstanceAmount(
  descriptor: DocumentTypeDescriptor,
  instance: DocumentInstance,
): RowAmount | null {
  const { data, acceptedOption, derivedTotals, linePriceRoundedFirst } = instance
  return resolveRowAmount(descriptor, data, acceptedOption, derivedTotals, linePriceRoundedFirst)
}

/** The gross the record states itself (`DocumentTypeDescriptor.statedTotalField`). Null when the
 *  type declares no such field or the record leaves it empty. */
export function statedTotalAmount(
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
): RowAmount | null {
  const field = descriptor.fields.find((f) => f.key === descriptor.statedTotalField)
  return field ? moneyFieldAmount(descriptor, field, data) : null
}

/** Source 2 of `resolveRowAmount`: the first top-level `money` field that carries a value, in its
 *  own declared currency. Null when none does. */
function firstMoneyFieldAmount(
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
): RowAmount | null {
  for (const field of descriptor.fields) {
    const amount = moneyFieldAmount(descriptor, field, data)
    if (amount) return amount
  }

  return null
}

function moneyFieldAmount(
  descriptor: DocumentTypeDescriptor,
  field: DocumentTypeDescriptor["fields"][number],
  data: Record<string, unknown>,
): RowAmount | null {
  if (field.kind !== "money") return null
  const raw = data[field.key]
  const amount = typeof raw === "number" ? raw : Number(raw)
  if (raw === undefined || raw === null || raw === "" || Number.isNaN(amount)) return null
  const currency =
    (field.currencyField ? (data[field.currencyField] as string | undefined) : field.currency) ??
    extractCurrency(descriptor, data)
  if (!currency) return null
  return { minor: toMinor(amount, currency), currency, fieldKey: field.key }
}
