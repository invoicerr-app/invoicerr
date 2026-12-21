/**
 * The rows below are the worked examples of the SST Technology Guide (SST160.3, chapter 5), with the
 * columns in the positions the guide's comma-separated layout gives them.
 */
import { describe, expect, it } from 'vitest';
import {
  InvalidSstFileError,
  parseSstBoundaryLine,
  parseSstRateLine,
  rateFractionToUnits,
} from './sst-files';

const TRIPLETS_EMPTY = Array(60).fill('').join(',');

function boundaryLine(cells: Record<number, string>): string {
  const row = Array(89).fill('');
  for (const [index, value] of Object.entries(cells)) row[Number(index)] = value;
  return row.join(',');
}

const ZIP_ROW: Record<number, string> = {
  0: 'Z',
  1: '20100101',
  2: '29991231',
  17: '84075',
  19: '84075',
  22: '49',
  24: '003',
};

describe('parseSstBoundaryLine', () => {
  it('reads a ZIP+4 row: nine-digit range, state, county, place and a special district', () => {
    const line =
      '4,20100101,29991231,,,,,,,,,,,,,,,84075,0001,84076,9999,,49,49,003,12345,,,,ST,98765,45,' +
      TRIPLETS_EMPTY;
    expect(parseSstBoundaryLine(line, 1)).toEqual({
      stateFips: '49',
      recordType: '4',
      low: '840750001',
      high: '840769999',
      beginDate: '20100101',
      endDate: '29991231',
      jurisdictions: [
        { level: 'state', code: '49' },
        { level: 'county', code: '003' },
        { level: 'place', code: '12345' },
        { level: 'special', code: '98765', type: '45' },
      ],
    });
  });

  it('reads a five-digit ZIP row with no place', () => {
    const record = parseSstBoundaryLine(boundaryLine({ ...ZIP_ROW, 23: '49' }), 2);
    expect(record?.low).toBe('84075');
    expect(record?.high).toBe('84075');
    expect(record?.jurisdictions).toEqual([
      { level: 'state', code: '49' },
      { level: 'county', code: '003' },
    ]);
  });

  it('a state indicator of 00 means no state tax applies there', () => {
    const record = parseSstBoundaryLine(boundaryLine({ ...ZIP_ROW, 23: '00' }), 3);
    expect(record?.jurisdictions).toEqual([{ level: 'county', code: '003' }]);
  });

  it('skips address records and blank lines', () => {
    const address = 'A,20030101,20051231,1000,2000,O,SW,SIMPLE,DR,,,,,Anywhere,84075,5545,,,,,,49,49,003';
    expect(parseSstBoundaryLine(address, 4)).toBeUndefined();
    expect(parseSstBoundaryLine('  ', 5)).toBeUndefined();
  });

  it('refuses an unknown record type, a bad state code or a bad ZIP, naming the line', () => {
    expect(() => parseSstBoundaryLine(boundaryLine({ 0: 'X' }), 7)).toThrow(/Line 7/);
    const badState = boundaryLine({ ...ZIP_ROW, 22: '4' });
    const badZip = boundaryLine({ ...ZIP_ROW, 17: '8407' });
    expect(() => parseSstBoundaryLine(badState, 8)).toThrow(InvalidSstFileError);
    expect(() => parseSstBoundaryLine(badZip, 9)).toThrow(InvalidSstFileError);
  });
});

describe('parseSstRateLine', () => {
  it('reads the guide rate rows', () => {
    expect(parseSstRateLine('49,45,49,0.04875,0.04875,0.04875,0.04875,20040101,29991231', 1)).toEqual({
      stateFips: '49',
      jurisdictionType: '45',
      jurisdictionCode: '49',
      intrastateRate: '0.04875',
      interstateRate: '0.04875',
      beginDate: '20040101',
      endDate: '29991231',
    });
  });

  it('refuses a short row, a rate that is not a fraction, or a bad date', () => {
    expect(() => parseSstRateLine('49,45,49,0.04875', 2)).toThrow(InvalidSstFileError);
    expect(() => parseSstRateLine('49,45,49,4.875%,0.04875,0,0,20040101,29991231', 3)).toThrow(/rate/);
    expect(() => parseSstRateLine('49,45,49,0.04875,0.04875,0,0,2004-01-01,29991231', 4)).toThrow(/date/);
  });
});

describe('rateFractionToUnits', () => {
  it('converts without floating point drift', () => {
    expect(rateFractionToUnits('0.04875')).toBe(4_875_000);
    expect(rateFractionToUnits('0.0125')).toBe(1_250_000);
    expect(rateFractionToUnits('0')).toBe(0);
    expect(rateFractionToUnits('0.1') + rateFractionToUnits('0.2')).toBe(rateFractionToUnits('0.3'));
  });
});
