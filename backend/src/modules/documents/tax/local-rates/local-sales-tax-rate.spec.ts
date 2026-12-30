import { describe, expect, it } from 'vitest';
import { defaultTaxSystemRegistry } from '../tax-systems/registry';
import { SalesTaxSystemSpec } from '../types';
import { localSalesTaxRate, SalesTaxAddress } from './local-sales-tax-rate';
import { SstBoundaryRecord, SstRateRecord } from './sst-files';
import { InMemorySstStore } from './sst-lookup';

const FOREVER = { beginDate: '20040101', endDate: '29991231' };

/** A synthetic country: state "AA" (FIPS 01, origin-sourced) and "BB" (FIPS 02), "CC" unmapped. */
const system: SalesTaxSystemSpec = {
  kind: 'SALES_TAX',
  stateRates: { AA: 4, BB: 5, CC: 6 },
  localRates: { stateFipsCodes: { AA: '01', BB: '02' }, originSourcedIntrastate: ['AA'] },
};

function zip(stateFips: string, code: string, county: string): SstBoundaryRecord {
  return {
    stateFips,
    recordType: 'Z',
    low: code,
    high: code,
    ...FOREVER,
    jurisdictions: [
      { level: 'state', code: stateFips },
      { level: 'county', code: county },
    ],
  };
}

function rate(stateFips: string, type: string, code: string, value: string): SstRateRecord {
  return {
    stateFips,
    jurisdictionType: type,
    jurisdictionCode: code,
    intrastateRate: value,
    interstateRate: value,
    ...FOREVER,
  };
}

const store = new InMemorySstStore(
  [zip('01', '10001', '001'), zip('01', '10002', '002'), zip('02', '20001', '001')],
  [
    rate('01', '45', '01', '0.04'),
    rate('01', '00', '001', '0.01'),
    rate('01', '00', '002', '0.02'),
    rate('02', '45', '02', '0.05'),
    rate('02', '00', '001', '0.015'),
  ],
);

const DATE = new Date('2026-12-20T00:00:00Z');

describe('localSalesTaxRate', () => {
  it("an in-state sale in an origin-sourced state is taxed at the seller's address", async () => {
    const result = await localSalesTaxRate(
      system,
      { subdivision: 'AA', postalCode: '10001' },
      { subdivision: 'aa', postalCode: '10002' },
      DATE,
      store,
    );
    expect(result).toBe(5);
  });

  it("an in-state sale in any other state, and every sale from another state, at the buyer's", async () => {
    const seller = { subdivision: 'BB', postalCode: '20001' };
    expect(await localSalesTaxRate(system, seller, seller, DATE, store)).toBe(6.5);
    const buyer = { subdivision: 'AA', postalCode: '10002' };
    expect(await localSalesTaxRate(system, seller, buyer, DATE, store)).toBe(6);
  });

  it('a state the data does not map, a missing postal code, or no local data at all: undefined', async () => {
    const seller = { subdivision: 'AA', postalCode: '10001' };
    const lookup = (buyer: SalesTaxAddress, spec: SalesTaxSystemSpec = system) =>
      localSalesTaxRate(spec, seller, buyer, DATE, store);
    expect(await lookup({ subdivision: 'CC', postalCode: '30001' })).toBeUndefined();
    expect(await lookup({ subdivision: 'BB', postalCode: ' ' })).toBeUndefined();
    expect(await lookup({ subdivision: null, postalCode: '20001' })).toBeUndefined();
    const statesOnly: SalesTaxSystemSpec = { kind: 'SALES_TAX', stateRates: { BB: 5 } };
    expect(await lookup({ subdivision: 'BB', postalCode: '20001' }, statesOnly)).toBeUndefined();
  });
});

describe('local rates in the shipped country data', () => {
  const sales = defaultTaxSystemRegistry
    .countries()
    .map((countryCode) => defaultTaxSystemRegistry.resolve(countryCode)?.taxSystem)
    .filter((spec): spec is SalesTaxSystemSpec => spec?.kind === 'SALES_TAX' && !!spec.localRates);

  it('at least one sales tax country maps its states to rate files', () => {
    expect(sales.length).toBeGreaterThan(0);
  });

  it('every mapped state has a base rate and a two-digit FIPS code, every origin-sourced state is mapped', () => {
    for (const spec of sales) {
      const local = spec.localRates!;
      for (const [state, fips] of Object.entries(local.stateFipsCodes)) {
        expect(spec.stateRates[state], state).toBeTypeOf('number');
        expect(fips, state).toMatch(/^\d{2}$/);
      }
      const fipsCodes = Object.values(local.stateFipsCodes);
      expect(new Set(fipsCodes).size).toBe(fipsCodes.length);
      for (const state of local.originSourcedIntrastate) {
        expect(spec.stateRates[state], state).toBeTypeOf('number');
      }
    }
  });

  it.each([
    ['AA', '34001'],
    ['AE', '09001'],
    ['AP', '96201'],
  ])(
    'returns undefined for US military postal code %s with no state rate file',
    async (state, postalCode) => {
      const us = defaultTaxSystemRegistry.resolve('US')?.taxSystem as SalesTaxSystemSpec;
      const result = await localSalesTaxRate(
        us,
        { subdivision: 'CA', postalCode: '94105' },
        { subdivision: state, postalCode },
        DATE,
        store,
      );
      expect(result).toBeUndefined();
    },
  );
});
