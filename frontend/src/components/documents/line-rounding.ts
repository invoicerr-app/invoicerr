import { createContext } from "react"

import { formatMajor, fromMinor, productToMinor, toMinor, unitPriceDecimals } from "@/lib/money"

/**
 * Which line rounding the record on screen follows: `DocumentInstance.linePriceRoundedFirst`, true
 * for a document issued while the unit price was still rounded before being multiplied, so that the
 * screen keeps showing the totals it was issued with. False (the default) everywhere else, a new
 * document included.
 */
export const LineRoundingContext = createContext(false)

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
