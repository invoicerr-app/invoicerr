import { useCountryReadiness } from "./use-country-readiness"
import { useCountryScopedQuery } from "./use-country-scoped-query"

export interface IdentifierRequirement {
  scheme: string
  label: string
  appliesTo: "COMPANY" | "INDIVIDUAL" | "BOTH"
  required: boolean
  pattern?: string
  helpText?: string
  helpTextKey?: string
}

// Mirrors backend/src/modules/documents/country-identifiers/country-identifiers.ts's
// RequiredIdentifiersDecision. `reason` is present, and `requirements` empty, ONLY when the
// country has no identifier-requirements file declared at all — never when the file exists but
// simply has nothing to say for this party type (that empty case carries no reason, and is not an
// error state a form needs to explain).
export interface RequiredIdentifiersResult {
  requirements: IdentifierRequirement[]
  reason?: string
}

export function useRequiredIdentifiers(
  countryCode: string | undefined | null,
  partyType: "COMPANY" | "INDIVIDUAL",
) {
  return useCountryScopedQuery<RequiredIdentifiersResult>(
    ["required-identifiers", countryCode, partyType],
    countryCode,
    (country) => `/api/documents/required-identifiers?countryCode=${country}&partyType=${partyType}`,
  )
}

/**
 * The help text a form shows beside an identifier field. A requirement from the country catalog is
 * explained by its own translated `helpTextKey`, never by the API's English `helpText`, which only
 * names the expected shape for a refusal. A requirement the frontend adds itself (`withVatIdentifier`,
 * a B2G-only scheme) already carries display text.
 */
export function identifierHelpText(
  requirement: IdentifierRequirement,
  catalogRequirements: IdentifierRequirement[] | undefined,
  t: (key: string, defaultValue: string) => string,
): string | undefined {
  if (!catalogRequirements?.includes(requirement)) return requirement.helpText
  return requirement.helpTextKey ? t(requirement.helpTextKey, "") : undefined
}

/**
 * A `VAT`-scheme identifier is a requirement of the EN 16931 invoice FORMAT itself — the seller VAT
 * identifier (BT-31, `cac:PartyTaxScheme`) is what a standard-rated or intra-Community line needs to
 * export validly (BR-S-02/BR-IC-02), regardless of which country the seller is in. That is a
 * different concern from `country-identifiers`, which exists to express what a country demands IN
 * ADDITION (SIRET, Leitweg-ID, Codice Destinatario…). Gating the VAT field on that per-country catalog
 * was a layering mistake: a country with no `country-identifiers/data/<cc>.json` file (e.g. Italy,
 * Poland) still needs to let its companies record a VAT number, or every one of their invoices is
 * unexportable the moment a line is standard-rated or crosses a border.
 *
 * This appends a synthetic, generic VAT requirement ONLY when the catalog is silent on the `VAT`
 * scheme for this country — France, Germany and Portugal already declare their own (with a localized
 * label/pattern/help text), and this must never duplicate those. `required` is always `false`: the
 * backend never conditions company creation or editing on having a VAT number (a company below the
 * VAT-registration threshold, or in a country the format's own VAT concept doesn't apply to, must
 * still be able to complete onboarding and save settings), exactly like every VAT scheme this catalog
 * itself already declares (see fr.json/de.json/pt.json's own `required: false` VAT entries — none of
 * them make it mandatory either, for the same reason).
 *
 * A sales tax country has no VAT number to offer. A value already stored there is still listed with
 * the other identifiers on file.
 */
export function withVatIdentifier(
  requirements: IdentifierRequirement[] | undefined,
  label: string,
  helpText: string,
  taxSystemKind?: string,
): IdentifierRequirement[] | undefined {
  if (!requirements || taxSystemKind === "SALES_TAX") return requirements
  if (requirements.some((r) => r.scheme === "VAT")) return requirements
  return [...requirements, { scheme: "VAT", label, appliesTo: "COMPANY", required: false, helpText }]
}

/** `withVatIdentifier` for a company form, which knows its country before any company exists. */
export function useVatIdentifier(
  countryCode: string | undefined,
  requirements: IdentifierRequirement[] | undefined,
  label: string,
  helpText: string,
): IdentifierRequirement[] | undefined {
  const taxSystemKind = useCountryReadiness(countryCode || undefined).data?.taxSystemKind
  return withVatIdentifier(requirements, label, helpText, taxSystemKind)
}
