import countries from "./countries.json"
import subdivisions from "./subdivisions.json"

/** Document languages this app offers — mirrors the backend's own
 *  `documents/rendering/language/supported-languages.ts#SUPPORTED_RENDER_LANGUAGES`, because a
 *  language the render layer cannot translate would silently fall back to English. */
export const DOCUMENT_LANGUAGE_CODES = ["en", "fr", "it", "pl", "de", "pt"] as const

export type DocumentLanguage = (typeof DOCUMENT_LANGUAGE_CODES)[number]

interface PostalCodeRule {
  /** Anchored regular expression a postal code of this country matches. */
  pattern: string
  /** Valid codes shown in the format error, as written in the country. */
  example: string
}

interface CountryReference {
  currency?: string
  documentLanguage?: string
  /** BCP 47 locale a document of a company established here writes amounts and dates in. */
  documentLocale?: string
  postalCode?: PostalCodeRule
}

export interface Subdivision {
  /** The code printed in an address (the USPS abbreviation for the United States). */
  code: string
  name: string
}

const REFERENCE: Partial<Record<string, CountryReference>> = countries
const SUBDIVISIONS: Partial<Record<string, Subdivision[]>> = subdivisions

/** Locales a company can pick for its documents: one per document language, plus every country default. */
export const DOCUMENT_LOCALES: string[] = Array.from(
  new Set([
    "en-GB",
    "fr-FR",
    "it-IT",
    "pl-PL",
    "de-DE",
    "pt-PT",
    ...Object.values(REFERENCE).flatMap((reference) =>
      reference?.documentLocale ? [reference.documentLocale] : [],
    ),
  ]),
).sort((a, b) => a.localeCompare(b))

function referenceFor(countryCode: string | null | undefined): CountryReference | undefined {
  const normalized = countryCode?.trim().toUpperCase()
  return normalized ? REFERENCE[normalized] : undefined
}

function isDocumentLanguage(language: string | undefined): language is DocumentLanguage {
  return DOCUMENT_LANGUAGE_CODES.some((code) => code === language)
}

/** ISO 4217 currency most invoices to or from this ISO 3166-1 alpha-2 country use. */
export function currencyForCountry(countryCode: string | null | undefined): string | undefined {
  return referenceFor(countryCode)?.currency
}

/** Document language to suggest for a new client in this country, if there is one clear choice. */
export function documentLanguageForCountry(
  countryCode: string | null | undefined,
): DocumentLanguage | undefined {
  const language = referenceFor(countryCode)?.documentLanguage
  return isDocumentLanguage(language) ? language : undefined
}

/** Locale to suggest for a company's documents in this country, if the reference names one. */
export function documentLocaleForCountry(countryCode: string | null | undefined): string | undefined {
  return referenceFor(countryCode)?.documentLocale
}

/** What a company created in this country starts with: its currency and its documents' locale.
 *  `currency` is omitted when the country is unknown, so the server keeps its own default. */
export function companyDefaultsForCountry(countryCode: string | null | undefined): {
  currency?: string
  documentLocale: string | null
} {
  const currency = currencyForCountry(countryCode)
  return {
    ...(currency ? { currency } : {}),
    documentLocale: documentLocaleForCountry(countryCode) ?? null,
  }
}

/** The postal code format of this country, when the reference knows it. */
export function postalCodeRuleForCountry(countryCode: string | null | undefined): PostalCodeRule | undefined {
  return referenceFor(countryCode)?.postalCode
}

/** The states, provinces or territories an address in this country names, or `undefined` when an
 *  address there carries none. */
export function subdivisionsForCountry(countryCode: string | null | undefined): Subdivision[] | undefined {
  const normalized = countryCode?.trim().toUpperCase()
  return normalized ? SUBDIVISIONS[normalized] : undefined
}
