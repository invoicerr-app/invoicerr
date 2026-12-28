/**
 * Decimals per currency (ISO 4217). Used to live in the compliance engine, now removed — but this
 * is not a tax rule: it's the currency's own subdivision. The yen has no cents, the Kuwaiti dinar
 * has a thousand. Everything else is 2.
 */
const CURRENCY_DECIMALS: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
  TND: 3,
};

export function decimalsFor(currency: string): number {
  return CURRENCY_DECIMALS[currency?.toUpperCase()] ?? 2;
}

export function toMinor(amount: number, currency: string): number {
  return Math.round(amount * 10 ** decimalsFor(currency));
}

/** `price * factor` in minor units, rounded ONCE on the product: a unit price may carry more decimals
 *  than its currency (0.004 EUR), so it is never rounded before being multiplied. The 15 significant
 *  digits drop binary noise (`1.005 * 100` = `100.49999999999999`) before rounding. */
export function productToMinor(price: number, factor: number, currency: string): number {
  return Math.round(Number((price * factor * 10 ** decimalsFor(currency)).toPrecision(15)));
}

/** How many decimals a unit price is written with: the currency's own, more only when the price
 *  really has them (8 at most). */
export function unitPriceDecimals(price: number, currency: string): number {
  let decimals = decimalsFor(currency);
  while (decimals < 8 && Number(price.toFixed(decimals)) !== price) decimals += 1;
  return decimals;
}

export function fromMinor(minor: number, currency: string): number {
  return minor / 10 ** decimalsFor(currency);
}

/** A minor-unit amount in MAJOR units, fixed to the currency's own decimal count: `1234` EUR ->
 *  `"12.34"`, `1234` JPY -> `"1234"`. The one rounding rule every rendered amount goes through. */
export function formatMinorFixed(minor: number, currency: string): string {
  return fromMinor(minor, currency).toFixed(decimalsFor(currency));
}

/** A major-unit amount fixed to the currency's own decimal count, grouped and punctuated the way
 *  `locale` writes numbers (`1234.5` USD in "en-US" -> `"1,234.50"`). Without a locale, the plain
 *  `toFixed` form (`"1234.50"`). */
export function formatAmount(amount: number, currency: string, locale?: string | null): string {
  const decimals = decimalsFor(currency);
  if (!locale) return amount.toFixed(decimals);
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
}

/** `formatMinorFixed` followed by the currency code as given (`"12.34 EUR"`), the same shape as the
 *  frontend's own `formatMinor` (`totals-calculator.ts`). With a `locale`, the number is written the
 *  way that locale writes it (`"1,234.56 USD"` in "en-US"). */
export function formatMinor(minor: number, currency: string, locale?: string | null): string {
  if (!locale) return `${formatMinorFixed(minor, currency)} ${currency}`;
  return `${formatAmount(fromMinor(minor, currency), currency, locale)} ${currency}`;
}

/** Whether a minor-unit amount fits the database's 32-bit integer columns. */
export function fitsIntColumn(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= 2_147_483_647;
}
