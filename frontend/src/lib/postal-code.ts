import { postalCodeRuleForCountry } from "@/lib/reference/countries"

/**
 * Format check for a postal code. A country whose reference entry (`lib/reference/countries.json`)
 * declares a `postalCode` rule is held to it (a United States ZIP or ZIP+4); any other country only
 * has values rejected that plainly aren't a postal code at all.
 *
 * Empty is valid: some countries have no postal code system, and an anchored, non-empty-minimum
 * pattern would otherwise reject a blank value exactly like it rejects a malformed one — there is no
 * way to tell the two apart from the string alone, so a blank string is trusted rather than blocked.
 * Case-insensitive: a UK ("SW1A 1AA") or NL ("1234 AB") code typed in lowercase is still a valid code,
 * not a format error — the field is never normalized to uppercase, so the check has to accept what
 * was actually typed.
 */
export function isValidPostalCode(value: string | null | undefined, countryCode?: string | null): boolean {
  if (!value) return true
  const rule = postalCodeRuleForCountry(countryCode)
  if (rule) return new RegExp(rule.pattern).test(value.trim())
  return /^[0-9A-Z\s-]{3,10}$/i.test(value)
}
