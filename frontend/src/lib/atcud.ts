import type { Company } from "@/types"

/** Whether this company's country requires the "ATCUD" validation-code scheme (issue #603) - reads
 *  the SAME backend-computed fact `GET /api/company/info` already carries
 *  (`country-policy/schema.ts#DocumentValidationCodeFact`), never a country-code literal decided
 *  here. A UX convenience only, never the enforcement:
 *  `documents/actions/atcud-issuance.ts#ensureAtcudIssuable` is the one place that ACTUALLY decides
 *  whether an invoice can be issued, from the exact same fact, looked up server-side from the
 *  company's real, server-resolved country
 *  (`country-policy/country-policy.ts#resolveCompanyCountryCode`). The settings nav hides the tab
 *  and the ATCUD screen shows a "not applicable" message when this is false - never a hard error. */
export function requiresAtcud(company: Pick<Company, "documentValidationCode"> | null | undefined): boolean {
  return company?.documentValidationCode?.scheme === "ATCUD"
}
