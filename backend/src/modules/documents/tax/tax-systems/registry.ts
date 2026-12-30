import { defaultComposedCountryCatalog } from '../../countries/registry';
import { defaultVatRateCatalog, VatRateCatalog } from '../../vat-rates/registry';
import { CountryTaxSystemProfile, TaxSystemSpec } from '../types';
import { CountryTaxSystemFact } from './schema';
import { byCodeUnit } from '@/lib/compare';

function buildIndex(files: CountryTaxSystemFact[]): Record<string, CountryTaxSystemFact> {
  const index: Record<string, CountryTaxSystemFact> = {};
  for (const f of files) index[f.countryCode.toUpperCase()] = f;
  return index;
}

/**
 * The default catalog content (issue #603 step 4): every country's own `taxSystem` section from the
 * composed per-country view, instead of this catalog's own `data/all.ts` directly. No import cycle
 * results, because `countries/compose.ts` reads the RAW loader (`tax/tax-systems/data/all.ts`'s own
 * `ALL_TAX_SYSTEM_FILES`), never this registry: see that file's own header. The dependency direction
 * is therefore one-way: this file depends on `countries/registry.ts`, which depends on
 * `countries/compose.ts`, which depends on `tax/tax-systems/data/all.ts`; nothing depends back on
 * this file from inside that chain. A country with no `taxSystem` section in the composed view is
 * simply left out here, the same "no permissive fallback" this catalog already held when it read
 * `ALL_TAX_SYSTEM_FILES` directly.
 */
function taxSystemFactsFromComposedCatalog(): CountryTaxSystemFact[] {
  const files: CountryTaxSystemFact[] = [];
  for (const countryCode of defaultComposedCountryCatalog.countries()) {
    const taxSystem = defaultComposedCountryCatalog.get(countryCode)?.taxSystem;
    if (taxSystem) files.push(taxSystem);
  }
  return files;
}

/**
 * Derives `standardRate`/`reducedRates` from `vat-rates/registry.ts` for a country whose fact did not
 * declare them explicitly — see `schema.ts`'s own header, "DELIBERATE NON-DUPLICATION". A `STANDARD`
 * category entry becomes `standardRate`; every `REDUCED`/`SUPER_REDUCED` entry becomes a member of
 * `reducedRates` (descending, matching the reference's own `[10, 5.5, 2.1]` ordering for France).
 * Returns `undefined` when no `STANDARD` entry exists in the vat-rates catalog for this country — the
 * caller then has nothing to fall back to beyond an EXPLICIT rate on the fact itself.
 */
function deriveRatesFromVatCatalog(
  countryCode: string,
  catalog: VatRateCatalog,
): { standardRate: number; reducedRates: number[] } | undefined {
  const rates = catalog.ratesFor(countryCode);
  const standard = rates.find((r) => r.category === 'STANDARD');
  if (!standard) return undefined;
  const reduced = rates
    .filter((r) => r.category === 'REDUCED' || r.category === 'SUPER_REDUCED')
    .map((r) => r.rate)
    .sort((a, b) => b - a);
  return { standardRate: standard.rate, reducedRates: reduced };
}

function toTaxSystemSpec(fact: CountryTaxSystemFact, catalog: VatRateCatalog): TaxSystemSpec {
  if (fact.kind === 'NONE') return { kind: 'NONE' };
  if (fact.kind === 'SALES_TAX') {
    return {
      kind: 'SALES_TAX',
      stateRates: fact.stateRates ?? {},
      ...(fact.scheduledStateRates ? { scheduledStateRates: fact.scheduledStateRates } : {}),
      nexusSubdivisions: fact.nexusSubdivisions,
      ...(fact.localRates
        ? {
            localRates: {
              stateFipsCodes: fact.localRates.stateFipsCodes,
              originSourcedIntrastate: fact.localRates.originSourcedIntrastate ?? [],
            },
          }
        : {}),
    };
  }
  const derived =
    fact.standardRate === undefined ? deriveRatesFromVatCatalog(fact.countryCode, catalog) : undefined;
  const standardRate = fact.standardRate ?? derived?.standardRate;
  if (standardRate === undefined) {
    throw new Error(
      `tax-systems/data/${fact.countryCode.toLowerCase()}.json declares kind "${fact.kind}" with no ` +
        `standardRate, and vat-rates/ has no STANDARD-category catalog for "${fact.countryCode}" to ` +
        'derive one from — a VAT/GST country must have a standard rate from one source or the other.',
    );
  }
  return {
    kind: fact.kind,
    standardRate,
    reducedRates: fact.reducedRates ?? derived?.reducedRates ?? [],
    schemes: fact.schemes ?? ['STANDARD'],
    hasDomesticZeroRate: fact.hasDomesticZeroRate,
    domesticTerritories: fact.domesticTerritories?.countries,
  };
}

/**
 * In-memory view of the tax-system catalog — the same role `vat-rates/registry.ts`'s `VatRateCatalog`
 * and `country-identifiers/registry.ts` play for their own concerns. `resolve-invoice-tax.ts` is the
 * one consumer: it resolves the SELLER's profile (must exist — see that file's own guard) and,
 * OPTIONALLY, the BUYER's (a missing buyer profile is exactly the "no destination rate table" fact
 * that makes an OSS sale to an uncatalogued country a NAMED block rather than a guess).
 *
 * The constructor still takes a plain `CountryTaxSystemFact[]` (never the composed catalog itself),
 * so an explicit, smaller list still works exactly as before for every existing caller and test (e.g.
 * `new TaxSystemRegistry([FR_FACT])`): only the NO-ARGUMENT default changed where it reads from.
 */
export class TaxSystemRegistry {
  private readonly files: Record<string, CountryTaxSystemFact>;

  constructor(
    files: CountryTaxSystemFact[] = taxSystemFactsFromComposedCatalog(),
    private readonly vatRateCatalog: VatRateCatalog = defaultVatRateCatalog,
  ) {
    this.files = buildIndex(files);
  }

  has(countryCode: string): boolean {
    return !!this.files[(countryCode ?? '').toUpperCase()];
  }

  countries(): string[] {
    return Object.keys(this.files).sort(byCodeUnit);
  }

  /** `undefined` for a country with no known tax-system fact — deliberately NOT a fallback profile,
   *  the same "no permissive default" every sibling registry in this module family holds. */
  resolve(countryCode: string): CountryTaxSystemProfile | undefined {
    const fact = this.files[(countryCode ?? '').toUpperCase()];
    if (!fact) return undefined;
    return { countryCode: fact.countryCode, taxSystem: toTaxSystemSpec(fact, this.vatRateCatalog) };
  }
}

export const defaultTaxSystemRegistry = new TaxSystemRegistry();
