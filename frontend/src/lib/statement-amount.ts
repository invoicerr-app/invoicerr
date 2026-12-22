const UNICODE_MINUS = /[\u2010-\u2015\u2212\uFE63\uFF0D]/g;
/** Currency units `\p{Sc}` does not cover. */
const CURRENCY_WORDS = /z\u0142|K\u010d|Fr\.|kr|Ft|lei/gi;

/**
 * Preview mirror of the backend's `parseCsvAmount` (bank-reconciliation/parse-csv.ts): same accepted
 * notations, `null` where the import would report a row error.
 */
export function parseStatementAmount(
  raw: string,
  decimalSeparator: "," | ".",
  currency: string,
): number | null {
  let text = raw
    .replace(UNICODE_MINUS, "-")
    .replace(new RegExp(currency.replace(/[^a-z]/gi, "") || "(?!)", "gi"), "")
    .replace(CURRENCY_WORDS, "")
    .replace(/[\s'\u2019\p{Sc}]/gu, "")

  const signs: number[] = []
  // `keep` is what stays of the match: only the parentheses pattern has a group to keep.
  const take = (pattern: RegExp, sign: number, keep = "") => {
    if (!pattern.test(text)) return
    signs.push(sign)
    text = text.replace(pattern, keep)
  }
  take(/^\((.*)\)$/, -1, "$1")
  take(/^DR|DR$/i, -1)
  take(/^CR|CR$/i, 1)
  // "45.-" and "45,-" mean "no cents" (CH, DE, Nordics), not a debit: refused rather than guessed.
  if (/[.,]-$/.test(text)) return null
  take(/^-|-$/, -1)
  take(/^\+|\+$/, 1)
  if (new Set(signs).size > 1 || !/^[\d.,]+$/.test(text)) return null

  const thousandsSeparator = decimalSeparator === "," ? "." : ","
  const stripped = text.split(thousandsSeparator).join("")
  const value = Number(decimalSeparator === "," ? stripped.replace(",", ".") : stripped)
  if (stripped === "" || !Number.isFinite(value)) return null
  return signs[0] === -1 ? -value : value
}
