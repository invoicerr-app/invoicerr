/**
 * The country TAX-SYSTEM catalog — the cross-border tax engine's input for the seller's (and, when known,
 * the buyer's) `CountryTaxSystemProfile` (`../types.ts`). Same "a country is data" shape as
 * `vat-rates/schema.ts` and `country-identifiers/schema.ts`, for a DIFFERENT concern: not what a user
 * picks from a dropdown (`vat-rates/`), but what the CROSS-BORDER TAX ENGINE (`../tax-engine.ts`)
 * assumes about a country's rate structure — its kind (VAT/GST/SALES_TAX/NONE), its standard/reduced
 * rates, and (France only, sourced) whether it has a domestic zero rate at all.
 *
 * CARRIED OVER, not a fresh guess: every value here is read from the removed compliance engine's own
 * `CountryComplianceProfile.taxSystem` (git tag `avant-refonte-documents:backend/src/compliance/
 * profiles/data/{fr,us,it}.ts` and `.../archetypes.ts` for SA/AE/IN/QA, all built from the same
 * `vat()`/`gst()`/`noTax()` helpers) — see each `data/*.json` file's own `provenance` for exactly
 * which reference line it was read from and what a real citation would still need.
 *
 * DELIBERATE NON-DUPLICATION: France's own rate LADDER (20/10/5.5/2.1) is not re-typed here — it is
 * DERIVED from `vat-rates/registry.ts` at load time (`from-vat-rates.ts`), the same way the removed compliance
 * engine's OWN `tax-rates/consistency.spec.ts` existed only to catch the two catalogs drifting apart.
 * Deriving instead of duplicating makes that whole category of drift structurally impossible for any
 * country whose vat-rates catalog is the primary source. `hasDomesticZeroRate` and `schemes` are the two facts
 * `vat-rates/` cannot derive (a rate ladder does not say whether ONE of its own entries constitutes a
 * true zero-RATED (not exempt) supply, nor which VAT SCHEMES — franchise-en-base, standard — a seller
 * in that country can hold) — those stay in this catalog's own JSON, sourced independently.
 */

import {
  LegalProvenance,
  ProvenanceMessages,
  provenanceProblem,
  UnverifiedProvenance,
} from '../../provenance';

export type TaxSystemProvenance = LegalProvenance | UnverifiedProvenance;

export type CountryTaxSystemKind = 'VAT' | 'GST' | 'SALES_TAX' | 'NONE';

export interface CountryTaxSystemFact {
  countryCode: string; // ISO 3166-1 alpha-2, uppercase — must match the file's own name
  kind: CountryTaxSystemKind;
  /** VAT/GST only. When omitted for a VAT/GST country, `registry.ts` derives it from
   *  `vat-rates/registry.ts`'s own STANDARD-category entry for the same country (see this file's own
   *  header, "DELIBERATE NON-DUPLICATION") — an explicit value here is only needed for a country
   *  `vat-rates/` does not catalog at all (Italy, Saudi Arabia, the UAE, India, Qatar today). */
  standardRate?: number;
  reducedRates?: number[];
  /** France only, sourced — see `data/fr.json`. Absent (not `false`) for every other country: "not
   *  established", never a guessed `true`. */
  hasDomesticZeroRate?: boolean;
  schemes?: ('STANDARD' | 'FRANCHISE_BASE' | 'EXEMPT')[];
  /** VAT/GST only: other countries (ISO alpha-2) inside this country's tax territory. A sale from this
   *  country to one of them is taxed as a domestic sale. */
  domesticTerritories?: { countries: string[]; provenance: TaxSystemProvenance };
  /** SALES_TAX only (`kind: 'SALES_TAX'`, the United States today). */
  stateRates?: Record<string, number>;
  /** SALES_TAX only: enacted changes to `stateRates`, keyed by the same subdivision codes. */
  scheduledStateRates?: Record<string, ScheduledStateRate[]>;
  nexusSubdivisions?: string[];
  /** SALES_TAX only: where county, city and district rates come from, and which states it covers. */
  localRates?: LocalSalesTaxRatesFact;
  provenance: TaxSystemProvenance;
  notes?: string;
}

/** A new base rate a state has enacted, applying to invoices issued from `from` (YYYY-MM-DD). */
export interface ScheduledStateRate {
  from: string;
  rate: number;
  provenance: TaxSystemProvenance;
}

/** The published files a sales tax country's local rates are read from. `SST_RATE_AND_BOUNDARY_FILES`
 *  is the Streamlined Sales Tax rate and boundary file format; each covered state is keyed by its
 *  subdivision code, with the FIPS state code its files use. */
export interface LocalSalesTaxRatesFact {
  source: 'SST_RATE_AND_BOUNDARY_FILES';
  stateFipsCodes: Record<string, string>;
  /** States where an in-state sale takes the rate of the seller's place of business, not the buyer's. */
  originSourcedIntrastate?: string[];
  provenance: TaxSystemProvenance;
}

export class InvalidTaxSystemProvenanceError extends Error {}
export class InvalidScheduledStateRateError extends Error {}

function isIsoDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** A typo in a scheduled change would otherwise go unnoticed until its date arrives. */
function assertValidScheduledStateRate(
  fact: CountryTaxSystemFact,
  state: string,
  change: ScheduledStateRate,
  context: string,
): void {
  const where = `${context}.scheduledStateRates.${state}: tax-system fact for "${fact.countryCode}"`;
  if (fact.stateRates?.[state] === undefined) {
    throw new InvalidScheduledStateRateError(`${where} schedules a state absent from stateRates.`);
  }
  if (!isIsoDate(change.from)) {
    throw new InvalidScheduledStateRateError(`${where} has a "from" that is not a YYYY-MM-DD date.`);
  }
  if (!(change.rate >= 0 && change.rate <= 100)) {
    throw new InvalidScheduledStateRateError(`${where} has a rate outside 0 to 100.`);
  }
}

const TAX_SYSTEM_PROVENANCE_MESSAGES: ProvenanceMessages = {
  'no-kind': (context, countryCode) =>
    `${context}: tax-system fact for "${countryCode}" has no valid provenance (kind must be ` +
    '"legal" or "unverified") — a country tax-system fact may never exist without saying where ' +
    'it came from.',
  'legal-incomplete': (context, countryCode) =>
    `${context}: tax-system fact for "${countryCode}" claims "legal" provenance but is ` +
    'missing sourceText and/or sourceCheckedAt.',
  'unverified-no-note': (context, countryCode) =>
    `${context}: tax-system fact for "${countryCode}" is "unverified" but has no ` +
    'resolutionNote — an unverified fact must say what would settle it.',
};

/** The validity rule itself is the shared `provenanceProblem` (`../../provenance.ts`); only the
 *  error class and the messages above are this catalog's own. */
export function assertValidTaxSystemProvenance(fact: CountryTaxSystemFact, context: string): void {
  const problem = provenanceProblem(fact.provenance);
  if (problem) {
    throw new InvalidTaxSystemProvenanceError(
      TAX_SYSTEM_PROVENANCE_MESSAGES[problem](context, fact.countryCode),
    );
  }
  if (fact.domesticTerritories) {
    const territoryProblem = provenanceProblem(fact.domesticTerritories.provenance);
    if (territoryProblem) {
      throw new InvalidTaxSystemProvenanceError(
        TAX_SYSTEM_PROVENANCE_MESSAGES[territoryProblem](`${context}.domesticTerritories`, fact.countryCode),
      );
    }
  }
  for (const [state, changes] of Object.entries(fact.scheduledStateRates ?? {})) {
    for (const change of changes) {
      assertValidScheduledStateRate(fact, state, change, context);
      const changeProblem = provenanceProblem(change.provenance);
      if (changeProblem) {
        throw new InvalidTaxSystemProvenanceError(
          TAX_SYSTEM_PROVENANCE_MESSAGES[changeProblem](
            `${context}.scheduledStateRates.${state}`,
            fact.countryCode,
          ),
        );
      }
    }
  }
  if (fact.localRates) {
    const localProblem = provenanceProblem(fact.localRates.provenance);
    if (localProblem) {
      throw new InvalidTaxSystemProvenanceError(
        TAX_SYSTEM_PROVENANCE_MESSAGES[localProblem](`${context}.localRates`, fact.countryCode),
      );
    }
  }
}
