/**
 * Parsers for the Streamlined Sales Tax (SST) rate and boundary files, in the layout of the SST
 * Technology Guide (SST160.3, chapter 5): comma separated, no header row, leading zeros kept, dates
 * CCYYMMDD, rates as decimal fractions (0.0500 is 5%).
 *
 * Boundary rows: column A is the record type ("A" address, "4" ZIP+4, "Z" five-digit ZIP), R to U the
 * ZIP range, W the FIPS state code, X the state indicator ("00" when state tax does not apply), Y the
 * county, Z the place, then twenty special district triplets (source, code, taxing authority type)
 * from column AD. Address records are skipped: an invoice address is free text, never the normalised
 * street the address match requires, and the technology guide falls back to ZIP+4 then ZIP for it.
 */

export type SstJurisdictionRef =
  | { level: 'state' | 'county' | 'place'; code: string }
  | { level: 'special'; code: string; type: string };

export interface SstBoundaryRecord {
  stateFips: string;
  recordType: '4' | 'Z';
  /** ZIP+4 records: nine digits (ZIP and extension); ZIP records: five digits. Inclusive range. */
  low: string;
  high: string;
  beginDate: string;
  endDate: string;
  jurisdictions: SstJurisdictionRef[];
}

export interface SstRateRecord {
  stateFips: string;
  jurisdictionType: string;
  jurisdictionCode: string;
  /** Decimal fractions exactly as published. */
  intrastateRate: string;
  interstateRate: string;
  beginDate: string;
  endDate: string;
}

export class InvalidSstFileError extends Error {}

const SPECIAL_DISTRICT_FIRST_COLUMN = 29;
const SPECIAL_DISTRICT_COUNT = 20;
const DATE = /^\d{8}$/;
const RATE = /^\d+(\.\d+)?$/;

function cells(line: string): string[] {
  return line.split(',').map((cell) => cell.trim().replace(/^"(.*)"$/, '$1'));
}

function assertDate(value: string, what: string, lineNumber: number): string {
  if (!DATE.test(value)) {
    throw new InvalidSstFileError(`Line ${lineNumber}: ${what} "${value}" is not a CCYYMMDD date.`);
  }
  return value;
}

interface ZipRange {
  low: string;
  high: string;
}

/** The inclusive ZIP (five digits) or ZIP+4 (nine digits) range of a boundary row. */
function boundaryZipRange(c: string[], recordType: '4' | 'Z', lineNumber: number): ZipRange {
  const zipLow = c[17] ?? '';
  const zipHigh = c[19] ?? '';
  if (!/^\d{5}$/.test(zipLow) || !/^\d{5}$/.test(zipHigh)) {
    throw new InvalidSstFileError(`Line ${lineNumber}: ZIP range "${zipLow}" to "${zipHigh}" is invalid.`);
  }
  if (recordType === 'Z') return { low: zipLow, high: zipHigh };
  const extLow = c[18] ?? '';
  const extHigh = c[20] ?? '';
  if (!/^\d{4}$/.test(extLow) || !/^\d{4}$/.test(extHigh)) {
    throw new InvalidSstFileError(`Line ${lineNumber}: ZIP+4 extension range is not four digits.`);
  }
  return { low: zipLow + extLow, high: zipHigh + extHigh };
}

/** The state, county, place and special district jurisdictions a boundary row points to. */
function boundaryJurisdictions(c: string[]): SstJurisdictionRef[] {
  const jurisdictions: SstJurisdictionRef[] = [];
  const stateIndicator = c[23] ?? '';
  if (stateIndicator && stateIndicator !== '00') jurisdictions.push({ level: 'state', code: stateIndicator });
  if (c[24]) jurisdictions.push({ level: 'county', code: c[24] });
  if (c[25]) jurisdictions.push({ level: 'place', code: c[25] });
  for (let i = 0; i < SPECIAL_DISTRICT_COUNT; i++) {
    const at = SPECIAL_DISTRICT_FIRST_COLUMN + i * 3;
    const code = c[at + 1];
    if (code) jurisdictions.push({ level: 'special', code, type: c[at + 2] ?? '' });
  }
  return jurisdictions;
}

/** One boundary row, or `undefined` for a blank line or an address-level record. */
export function parseSstBoundaryLine(line: string, lineNumber: number): SstBoundaryRecord | undefined {
  if (line.trim() === '') return undefined;
  const c = cells(line);
  const recordType = c[0];
  if (recordType === 'A') return undefined;
  if (recordType !== '4' && recordType !== 'Z') {
    throw new InvalidSstFileError(`Line ${lineNumber}: unknown boundary record type "${recordType}".`);
  }
  const stateFips = c[22] ?? '';
  if (!/^\d{2}$/.test(stateFips)) {
    throw new InvalidSstFileError(`Line ${lineNumber}: FIPS state code "${stateFips}" is not two digits.`);
  }
  const { low, high } = boundaryZipRange(c, recordType, lineNumber);
  const jurisdictions = boundaryJurisdictions(c);

  return {
    stateFips,
    recordType,
    low,
    high,
    beginDate: assertDate(c[1] ?? '', 'beginning effective date', lineNumber),
    endDate: assertDate(c[2] ?? '', 'ending effective date', lineNumber),
    jurisdictions,
  };
}

/** One rate row, or `undefined` for a blank line. */
export function parseSstRateLine(line: string, lineNumber: number): SstRateRecord | undefined {
  if (line.trim() === '') return undefined;
  const c = cells(line);
  if (c.length < 9) {
    throw new InvalidSstFileError(`Line ${lineNumber}: a rate row has 9 columns, found ${c.length}.`);
  }
  const [stateFips, jurisdictionType, jurisdictionCode, intrastateRate, interstateRate] = c;
  for (const rate of [intrastateRate, interstateRate]) {
    if (!RATE.test(rate)) {
      throw new InvalidSstFileError(`Line ${lineNumber}: rate "${rate}" is not a decimal fraction.`);
    }
  }
  return {
    stateFips,
    jurisdictionType,
    jurisdictionCode,
    intrastateRate,
    interstateRate,
    beginDate: assertDate(c[7], 'effective begin date', lineNumber),
    endDate: assertDate(c[8], 'effective end date', lineNumber),
  };
}

/** A decimal fraction as an integer count of 1e-8, so summing rates never drifts in floating point. */
export function rateFractionToUnits(rate: string): number {
  const [whole, fraction = ''] = rate.split('.');
  return Number(whole) * 100_000_000 + Number(fraction.padEnd(8, '0').slice(0, 8));
}
