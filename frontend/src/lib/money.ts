import { interfaceLocale } from "./interface-locale"

const CURRENCY_DECIMALS: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
  TND: 3,
}

export function decimalsFor(currency: string): number {
  return CURRENCY_DECIMALS[currency?.toUpperCase()] ?? 2
}

export function toMinor(amount: number, currency: string): number {
  return Math.round(amount * 10 ** decimalsFor(currency))
}

/** Same as the backend's `productToMinor`: round once, on the product, never on the unit price. */
export function productToMinor(price: number, factor: number, currency: string): number {
  return Math.round(Number((price * factor * 10 ** decimalsFor(currency)).toPrecision(15)))
}

/** How many decimals a unit price is written with, same rule as the backend's `unitPriceDecimals`:
 *  the currency's own, more only when the price really has them (8 at most). */
export function unitPriceDecimals(price: number, currency: string): number {
  let decimals = decimalsFor(currency)
  while (decimals < 8 && Number(price.toFixed(decimals)) !== price) decimals += 1
  return decimals
}

export function fromMinor(minor: number, currency: string): number {
  return minor / 10 ** decimalsFor(currency)
}

/** The one money formatter every screen uses, so a minor-unit amount never rounds differently from
 *  one view to the next. Formatted for the interface language (`€1,234.50` in English, `1 234,50 €`
 *  in French). A value that is not an ISO 4217 code (a placeholder such as an em dash) is printed
 *  after the localized number instead. */
export function formatMinor(minor: number, currency: string, locale?: string): string {
  return formatMajor(fromMinor(minor, currency), currency, locale)
}

/** `formatMinor` for an amount already in major units (`12.5` for 12.50 EUR). */
export function formatMajor(
  value: number,
  currency: string,
  locale: string = interfaceLocale(),
  decimals: number = decimalsFor(currency),
): string {
  const digits = { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  if (/^[A-Za-z]{3}$/.test(currency ?? "")) {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency, ...digits }).format(value)
    } catch {
      // An unknown locale falls through to the plain rendering below.
    }
  }
  const number = new Intl.NumberFormat(locale, digits).format(value)
  return currency ? `${number} ${currency}` : number
}
