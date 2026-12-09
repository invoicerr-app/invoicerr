import { describe, expect, it } from 'vitest';

import { aggregatePeriod } from './aggregate';
import {
  PeriodExportFormatRegistry,
  PeriodExportInput,
  UnknownPeriodExportFormatError,
} from './export-format';
import { genericCsvFormat } from './generic-csv-format';
import { defaultPeriodExportFormats } from './period-export-formats';
import { fixtureObligation, monthSource } from './period-test-fixtures';

function inputFor(version = 1): PeriodExportInput {
  const aggregation = fixtureObligation().aggregation!;
  return {
    obligationId: 'fixture:summary',
    channelId: 'generic-csv',
    period: { kind: 'month', key: '2026-03', start: '2026-03-01', end: '2026-03-31' },
    version,
    aggregation,
    rows: aggregatePeriod(aggregation, monthSource()).rows,
    company: { name: 'Seller', profile: {} },
  };
}

describe('generic-csv period export format', () => {
  it('writes the month of two invoices and a credit note byte for byte', () => {
    const file = genericCsvFormat.build(inputFor());
    expect(file.content).toBe(
      'buyerVatId,supplyKind,amount,currency,documents\n' +
        'BUYER-A,goods,71,EUR,2\n' +
        'BUYER-A,service,20,EUR,1\n' +
        'BUYER-B,goods,50,EUR,1\n',
    );
    expect(file.filename).toBe('fixture-summary-2026-03-v1.csv');
    expect(file.mimeType).toBe('text/csv; charset=utf-8');
  });

  it('writes a negative row and keeps the currency decimals when rounding to the minor unit', () => {
    const input = inputFor(2);
    input.aggregation = { ...input.aggregation, rounding: { to: 'minor', method: 'down' } };
    input.rows = [
      { keys: { buyerVatId: 'BUYER-C', supplyKind: 'goods' }, amountMinor: -4005, documentCount: 1 },
    ];
    const file = genericCsvFormat.build(input);
    expect(file.content).toBe(
      'buyerVatId,supplyKind,amount,currency,documents\nBUYER-C,goods,-40.05,EUR,1\n',
    );
    expect(file.filename).toBe('fixture-summary-2026-03-v2.csv');
  });

  it('quotes a key that holds a comma', () => {
    const input = inputFor();
    input.rows = [{ keys: { buyerVatId: 'A,B', supplyKind: 'goods' }, amountMinor: 100, documentCount: 1 }];
    expect(genericCsvFormat.build(input).content.split('\n')[1]).toBe('"A,B",goods,1,EUR,1');
  });
});

describe('PeriodExportFormatRegistry', () => {
  it('serves the generic format under its channel id', () => {
    expect(defaultPeriodExportFormats.get('generic-csv')).toBe(genericCsvFormat);
  });

  it('refuses an unregistered channel id by name', () => {
    expect(() => defaultPeriodExportFormats.get('nope')).toThrow(UnknownPeriodExportFormatError);
  });

  it('refuses to register an id twice', () => {
    expect(() => new PeriodExportFormatRegistry([genericCsvFormat, genericCsvFormat])).toThrow(
      /registered twice/,
    );
  });
});
