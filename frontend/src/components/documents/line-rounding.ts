import { createContext } from "react"

import type { DocumentFieldDescriptor } from "@/components/documents/types"
import { formatMajor, fromMinor, productToMinor, toMinor, unitPriceDecimals } from "@/lib/money"

/**
 * Which line rounding the record on screen follows: `DocumentInstance.linePriceRoundedFirst`, true
 * for a document issued while the unit price was still rounded before being multiplied, so that the
 * screen keeps showing the totals it was issued with. False (the default) everywhere else, a new
 * document included.
 */
export const LineRoundingContext = createContext(false)

export interface LineRoundingRecord {
  /** True for a record issued while the unit price was rounded before being multiplied: its totals
   *  keep that rule, on screen too. */
  linePriceRoundedFirst?: boolean
}

/** Named, so that another boolean added to the same functions can never be read as this flag. */
export interface LineRoundingOptions {
  priceRoundedFirst?: boolean
}

/** One line's net in minor units, discount applied. */
export function lineNetMinor(
  unitPrice: number,
  quantity: number,
  discountPercent: number,
  currency: string,
  priceRoundedFirst = false,
): number {
  if (priceRoundedFirst) {
    return Math.round(toMinor(unitPrice, currency) * quantity * (1 - discountPercent / 100))
  }
  return productToMinor(unitPrice, quantity * (1 - discountPercent / 100), currency)
}

/** A unit price as printed: every decimal it has (0.004 is not 0.00), except on a record whose
 *  totals were computed from the rounded price. */
export function formatUnitPrice(price: number, currency: string, priceRoundedFirst = false): string {
  const printed = priceRoundedFirst ? fromMinor(toMinor(price, currency), currency) : price
  return formatMajor(printed, currency, undefined, unitPriceDecimals(printed, currency))
}

/**
 * The "quantity × unit price, less any discount" a row's own subfields describe - same field-KIND
 * detection `document-totals.tsx`'s `computeDocumentTotals` uses for the document-wide totals, so a
 * descriptor never has to name this shape by key. `undefined` when the row has no money subfield at
 * all (an array field that isn't priced lines, e.g. a plain list of identifiers): this is a mobile
 * convenience preview, not a value the form stores or a total anything downstream reads.
 */
export function detectPriceFields(rowFields: DocumentFieldDescriptor[]) {
  const moneyField = rowFields.find((f) => f.kind === "money")
  const numberField = rowFields.find((f) => f.kind === "number" && !f.key.toLowerCase().includes("discount"))
  const discountField = rowFields.find((f) => f.kind === "number" && f.key.toLowerCase().includes("discount"))
  return { moneyField, numberField, discountField }
}
