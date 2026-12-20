/**
 * The lookup against the SST Technology Guide's worked example (SST160.3, chapter 5): an address in
 * ZIP 84075-8944 sits in state 49 (4.875%), county 003 (1%) and place 12345 (1.25%), 7.125% combined.
 */
import { describe, expect, it } from 'vitest';
import { SstBoundaryRecord, SstRateRecord } from './sst-files';
import { InMemorySstStore, lookupSstCombinedRate } from './sst-lookup';

const FOREVER = { beginDate: '20040101', endDate: '29991231' };

function rate(type: string, code: string, intrastate: string, interstate = intrastate): SstRateRecord {
  return {
    stateFips: '49',
    jurisdictionType: type,
    jurisdictionCode: code,
    intrastateRate: intrastate,
    interstateRate: interstate,
    ...FOREVER,
  };
}

const RATES = [rate('45', '49', '0.04875'), rate('00', '003', '0.01'), rate('01', '12345', '0.0125')];

const ZIP4: SstBoundaryRecord = {
  stateFips: '49',
  recordType: '4',
  low: '840750001',
  high: '840769999',
  ...FOREVER,
  jurisdictions: [
    { level: 'state', code: '49' },
    { level: 'county', code: '003' },
    { level: 'place', code: '12345' },
  ],
};

const ZIP5: SstBoundaryRecord = {
  stateFips: '49',
  recordType: 'Z',
  low: '84075',
  high: '84075',
  ...FOREVER,
  jurisdictions: [
    { level: 'state', code: '49' },
    { level: 'county', code: '003' },
  ],
};

const query = (postalCode: string, date = '20261220', intrastate = true) => ({
  stateFips: '49',
  postalCode,
  date,
  intrastate,
});

describe('lookupSstCombinedRate', () => {
  it('ZIP+4 match: state, county and place summed, 7.125%', async () => {
    const store = new InMemorySstStore([ZIP4, ZIP5], RATES);
    expect(await lookupSstCombinedRate(store, query('84075-8944'))).toBe(7.125);
  });

  it('five-digit ZIP, or a ZIP+4 no row covers: the ZIP record, here without a place', async () => {
    const store = new InMemorySstStore([ZIP5], RATES);
    expect(await lookupSstCombinedRate(store, query('84075'))).toBe(5.875);
    expect(await lookupSstCombinedRate(store, query('84075-8944'))).toBe(5.875);
  });

  it('several ZIP rows for one ZIP: the lowest combined rate', async () => {
    const place = { level: 'place' as const, code: '12345' };
    const withPlace = { ...ZIP5, jurisdictions: [...ZIP5.jurisdictions, place] };
    const store = new InMemorySstStore([withPlace, ZIP5], RATES);
    expect(await lookupSstCombinedRate(store, query('84075'))).toBe(5.875);
  });

  it('rows outside their effective dates are ignored, so an old rate never applies to a new invoice', async () => {
    const old = { ...RATES[2], intrastateRate: '0.02', interstateRate: '0.02', endDate: '20251231' };
    const current = { ...RATES[2], beginDate: '20260101' };
    const store = new InMemorySstStore([ZIP4], [RATES[0], RATES[1], old, current]);
    expect(await lookupSstCombinedRate(store, query('840758944', '20250601'))).toBe(7.875);
    expect(await lookupSstCombinedRate(store, query('840758944', '20260601'))).toBe(7.125);
  });

  it('a jurisdiction named by the boundary with no rate: undefined, never a partial sum', async () => {
    const store = new InMemorySstStore([ZIP4], RATES.slice(0, 2));
    expect(await lookupSstCombinedRate(store, query('840758944'))).toBeUndefined();
  });

  it('an uncovered ZIP, or a postal code that is not five or nine digits: undefined', async () => {
    const store = new InMemorySstStore([ZIP4, ZIP5], RATES);
    expect(await lookupSstCombinedRate(store, query('99999'))).toBeUndefined();
    expect(await lookupSstCombinedRate(store, query('8407'))).toBeUndefined();
  });

  it('an interstate sale reads the interstate column', async () => {
    const store = new InMemorySstStore([ZIP5], [rate('45', '49', '0.04875'), rate('00', '003', '0.01', '0')]);
    expect(await lookupSstCombinedRate(store, query('84075', '20261220', false))).toBe(4.875);
  });

  it('a special district sharing a place code is told apart by its type', async () => {
    const boundary: SstBoundaryRecord = {
      ...ZIP5,
      jurisdictions: [...ZIP5.jurisdictions, { level: 'special', code: '12345', type: '45' }],
    };
    const store = new InMemorySstStore([boundary], [...RATES, rate('45', '12345', '0.003')]);
    expect(await lookupSstCombinedRate(store, query('84075'))).toBe(6.175);
  });
});
