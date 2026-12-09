import { describe, expect, it } from 'vitest';

import { aggregatePeriod, fingerprintSource, roundAmount } from './aggregate';
import { fixtureObligation, line, monthDocuments, monthSource } from './period-test-fixtures';

const aggregation = fixtureObligation().aggregation!;

describe('aggregatePeriod', () => {
  it('groups by buyer and supply kind, counts a credit note negatively and rounds each row once', () => {
    const { rows, undetermined } = aggregatePeriod(aggregation, monthSource());
    expect(undetermined).toEqual([]);
    expect(rows).toEqual([
      { keys: { buyerVatId: 'BUYER-A', supplyKind: 'goods' }, amountMinor: 7100, documentCount: 2 },
      { keys: { buyerVatId: 'BUYER-A', supplyKind: 'service' }, amountMinor: 2000, documentCount: 1 },
      { keys: { buyerVatId: 'BUYER-B', supplyKind: 'goods' }, amountMinor: 5000, documentCount: 1 },
    ]);
  });

  it('sums the chosen amount field', () => {
    const { rows } = aggregatePeriod(
      { ...aggregation, amountField: 'gross', rounding: { to: 'minor', method: 'down' } },
      monthSource(),
    );
    expect(rows[2].amountMinor).toBe(6000);
  });

  it('leaves a row negative when credits exceed sales', () => {
    const source = {
      documents: [
        {
          ...monthDocuments()[2],
          documentId: 'cn-2',
          label: 'CN-2',
          buyerVatId: 'BUYER-C',
          lines: [line('goods', 4000)],
        },
      ],
      undetermined: [],
    };
    expect(aggregatePeriod(aggregation, source).rows[0].amountMinor).toBe(-4000);
  });

  it('counts a document once per row even when several of its lines fall in it', () => {
    const source = {
      documents: [{ ...monthDocuments()[0], lines: [line('goods', 10000), line('goods', 20000)] }],
      undetermined: [],
    };
    expect(aggregatePeriod(aggregation, source).rows).toEqual([
      { keys: { buyerVatId: 'BUYER-A', supplyKind: 'goods' }, amountMinor: 30000, documentCount: 1 },
    ]);
  });

  it('keeps a document with no buyer VAT number out of the rows and says why', () => {
    const source = { documents: [{ ...monthDocuments()[1], buyerVatId: undefined }], undetermined: [] };
    const result = aggregatePeriod(aggregation, source);
    expect(result.rows).toEqual([]);
    expect(result.undetermined).toEqual([
      { documentId: 'inv-2', label: 'INV-2', reason: 'The buyer has no VAT number on this document.' },
    ]);
  });

  it('keeps a document with a line of unknown supply kind out when grouping by supply kind', () => {
    const source = {
      documents: [{ ...monthDocuments()[1], lines: [line(undefined, 5000)] }],
      undetermined: [],
    };
    expect(aggregatePeriod(aggregation, source).undetermined[0].reason).toMatch(/supply kind/);
  });

  it('does not need a line nature when the obligation does not group by supply kind', () => {
    const source = {
      documents: [{ ...monthDocuments()[1], lines: [line(undefined, 5000)] }],
      undetermined: [],
    };
    const result = aggregatePeriod({ ...aggregation, groupBy: ['buyerVatId'] }, source);
    expect(result.rows).toEqual([{ keys: { buyerVatId: 'BUYER-B' }, amountMinor: 5000, documentCount: 1 }]);
  });

  it('upper-cases a buyer country key', () => {
    const source = { documents: [{ ...monthDocuments()[1], buyerCountryCode: 'zz' }], undetermined: [] };
    const result = aggregatePeriod({ ...aggregation, groupBy: ['buyerCountryCode'] }, source);
    expect(result.rows[0].keys).toEqual({ buyerCountryCode: 'ZZ' });
  });

  it('passes through the documents the classifier already left undetermined', () => {
    const source = {
      documents: [],
      undetermined: [{ documentId: 'x', label: 'X', reason: 'no client type' }],
    };
    expect(aggregatePeriod(aggregation, source).undetermined).toHaveLength(1);
  });
});

describe('aggregatePeriod, foreign currency', () => {
  const foreign = { ...monthDocuments()[1], currency: 'USD' };
  const byBuyer = { ...aggregation, groupBy: ['buyerVatId' as const] };

  it('is undetermined with its reason when no conversion is stored, never converted by a guess', () => {
    const result = aggregatePeriod(byBuyer, { documents: [foreign], undetermined: [] });
    expect(result.rows).toEqual([]);
    expect(result.undetermined[0].reason).toBe(
      'The document is in USD and this obligation is counted in EUR; no conversion is stored on the document and none is guessed.',
    );
  });

  it('is undetermined when the stored conversion is into another currency', () => {
    const converted = {
      ...foreign,
      frozenConversion: { currency: 'GBP', taxableMinor: 4500, vatMinor: 900 },
    };
    expect(aggregatePeriod(byBuyer, { documents: [converted], undetermined: [] }).undetermined).toHaveLength(
      1,
    );
  });

  it('counts the frozen converted amount when the document stores one', () => {
    const converted = {
      ...foreign,
      frozenConversion: { currency: 'EUR', taxableMinor: 4500, vatMinor: 900 },
    };
    const result = aggregatePeriod(byBuyer, { documents: [converted], undetermined: [] });
    expect(result.rows).toEqual([{ keys: { buyerVatId: 'BUYER-B' }, amountMinor: 4500, documentCount: 1 }]);
    const gross = aggregatePeriod(
      { ...byBuyer, amountField: 'gross' },
      { documents: [converted], undetermined: [] },
    );
    expect(gross.rows[0].amountMinor).toBe(5400);
  });

  it('is undetermined when the stored conversion lacks the counted amount', () => {
    const converted = { ...foreign, frozenConversion: { currency: 'EUR', vatMinor: 900 } };
    expect(
      aggregatePeriod(byBuyer, { documents: [converted], undetermined: [] }).undetermined[0].reason,
    ).toMatch(/does not hold the net amount/);
  });

  it('gives a single-kind document its whole stored conversion when grouped by supply kind', () => {
    const converted = {
      ...foreign,
      frozenConversion: { currency: 'EUR', taxableMinor: 4500, vatMinor: 900 },
    };
    expect(aggregatePeriod(aggregation, { documents: [converted], undetermined: [] }).rows).toEqual([
      { keys: { buyerVatId: 'BUYER-B', supplyKind: 'goods' }, amountMinor: 4500, documentCount: 1 },
    ]);
  });

  it('splits a stored conversion over the lines by their own amounts without losing a minor unit', () => {
    const mixed = {
      ...foreign,
      lines: [line('goods', 1000), line('service', 1000), line('service', 1000)],
      frozenConversion: { currency: 'EUR', taxableMinor: 10000, vatMinor: 0 },
    };
    const { rows } = aggregatePeriod(
      { ...aggregation, rounding: { to: 'minor', method: 'down' } },
      { documents: [mixed], undetermined: [] },
    );
    expect(rows.map((row) => [row.keys.supplyKind, row.amountMinor])).toEqual([
      ['goods', 3334],
      ['service', 6666],
    ]);
  });

  it('is undetermined when a line has no supply kind and the conversion has to be split', () => {
    const converted = {
      ...foreign,
      lines: [line(undefined, 1000)],
      frozenConversion: { currency: 'EUR', taxableMinor: 4500, vatMinor: 900 },
    };
    expect(
      aggregatePeriod(aggregation, { documents: [converted], undetermined: [] }).undetermined,
    ).toHaveLength(1);
  });
});

describe('roundAmount', () => {
  const half = (method: 'half-up' | 'half-even' | 'down') => ({ to: 'major' as const, method });

  it('keeps minor units untouched', () => {
    expect(roundAmount(12345, 'EUR', { to: 'minor', method: 'down' })).toBe(12345);
  });

  it('half-up rounds a tie away from zero, in both signs', () => {
    expect(roundAmount(12050, 'EUR', half('half-up'))).toBe(12100);
    expect(roundAmount(-12050, 'EUR', half('half-up'))).toBe(-12100);
    expect(roundAmount(12049, 'EUR', half('half-up'))).toBe(12000);
  });

  it('half-even rounds a tie to the even unit', () => {
    expect(roundAmount(12050, 'EUR', half('half-even'))).toBe(12000);
    expect(roundAmount(12150, 'EUR', half('half-even'))).toBe(12200);
    expect(roundAmount(12051, 'EUR', half('half-even'))).toBe(12100);
  });

  it('down truncates toward zero and never returns negative zero', () => {
    expect(roundAmount(12099, 'EUR', half('down'))).toBe(12000);
    expect(roundAmount(-12099, 'EUR', half('down'))).toBe(-12000);
    expect(Object.is(roundAmount(-40, 'EUR', half('down')), 0)).toBe(true);
  });

  it('uses the currency own subdivision', () => {
    expect(roundAmount(12500, 'KWD', half('half-up'))).toBe(13000);
    expect(roundAmount(12500, 'JPY', half('half-up'))).toBe(12500);
  });
});

describe('fingerprintSource', () => {
  it('is stable for the same documents in any order', () => {
    const forward = fingerprintSource(monthSource());
    const reversed = fingerprintSource({ documents: [...monthDocuments()].reverse(), undetermined: [] });
    expect(reversed).toBe(forward);
  });

  it('changes when a document joins the period', () => {
    const extra = { ...monthDocuments()[1], documentId: 'inv-3' };
    expect(fingerprintSource(monthSource([extra]))).not.toBe(fingerprintSource(monthSource()));
  });
});
