/**
 * The combined sales tax rate of a ZIP code, read from SST rate and boundary records the way the SST
 * Technology Guide (SST160.3, chapter 5, "Using the Rate and Boundary Files") queries them: the
 * ZIP+4 record first, the five-digit ZIP record when no ZIP+4 matches, every row dated so the
 * invoice date falls between its beginning and ending effective dates, then one rate per
 * jurisdiction the boundary row names, summed.
 */
import { rateFractionToUnits, SstBoundaryRecord, SstJurisdictionRef, SstRateRecord } from './sst-files';

/** Where the records live: Postgres in production (`sst-store.prisma.ts`), memory in tests. */
export interface SstStore {
  /** Boundary rows of that state and record type whose range holds `key` on `date` (CCYYMMDD). */
  boundaries(
    stateFips: string,
    recordType: '4' | 'Z',
    key: string,
    date: string,
  ): Promise<SstBoundaryRecord[]>;
  /** Rate rows of that state, effective on `date`, for any of these jurisdiction codes. */
  rates(stateFips: string, codes: string[], date: string): Promise<SstRateRecord[]>;
}

export interface SstRateQuery {
  stateFips: string;
  postalCode: string;
  /** CCYYMMDD. */
  date: string;
  /** Seller and buyer in the same state: picks the intrastate column, else the interstate one. */
  intrastate: boolean;
}

function matchRate(
  ref: SstJurisdictionRef,
  rates: SstRateRecord[],
  specials: SstJurisdictionRef[],
): SstRateRecord | undefined {
  return rates.find((rate) => {
    if (rate.jurisdictionCode !== ref.code) return false;
    switch (ref.level) {
      case 'state':
        return ref.code.length === 2;
      case 'county':
        return ref.code.length === 3;
      case 'place':
        // A special district may reuse a place's five-digit code: its own type tells them apart.
        return !specials.some(
          (special) =>
            special.level === 'special' &&
            special.code === rate.jurisdictionCode &&
            special.type === rate.jurisdictionType,
        );
      case 'special':
        return rate.jurisdictionType === ref.type;
      default:
        return false;
    }
  });
}

/** Combined rate in 1e-8 units, or `undefined` when a named jurisdiction has no rate on that date. */
function combinedUnits(boundary: SstBoundaryRecord, rates: SstRateRecord[], intrastate: boolean) {
  const specials = boundary.jurisdictions.filter((ref) => ref.level === 'special');
  let total = 0;
  for (const ref of boundary.jurisdictions) {
    const rate = matchRate(ref, rates, specials);
    if (!rate) return undefined;
    total += rateFractionToUnits(intrastate ? rate.intrastateRate : rate.interstateRate);
  }
  return total;
}

/**
 * The combined rate as a percentage (7.125 for 7.125%), or `undefined` when the files do not cover
 * this ZIP code on that date, or name a jurisdiction they give no rate for. Several matching ZIP
 * records take the lowest combined rate, which is what the guide requires for a ZIP area that spans
 * more than one rate.
 */
export async function lookupSstCombinedRate(
  store: SstStore,
  query: SstRateQuery,
): Promise<number | undefined> {
  const digits = query.postalCode.replace(/\D/g, '');
  if (digits.length !== 5 && digits.length !== 9) return undefined;

  let boundaries: SstBoundaryRecord[] = [];
  if (digits.length === 9) {
    boundaries = await store.boundaries(query.stateFips, '4', digits, query.date);
  }
  if (boundaries.length === 0) {
    boundaries = await store.boundaries(query.stateFips, 'Z', digits.slice(0, 5), query.date);
  }
  if (boundaries.length === 0) return undefined;

  const codes = [...new Set(boundaries.flatMap((boundary) => boundary.jurisdictions.map((ref) => ref.code)))];
  const rates = await store.rates(query.stateFips, codes, query.date);

  let lowest: number | undefined;
  for (const boundary of boundaries) {
    const units = combinedUnits(boundary, rates, query.intrastate);
    if (units === undefined) return undefined;
    if (lowest === undefined || units < lowest) lowest = units;
  }
  return lowest === undefined ? undefined : Number((lowest / 1_000_000).toFixed(6));
}

/** An `SstStore` over records held in memory: the network-free, database-free store tests use. */
export class InMemorySstStore implements SstStore {
  constructor(
    private readonly boundaryRecords: SstBoundaryRecord[],
    private readonly rateRecords: SstRateRecord[],
  ) {}

  async boundaries(stateFips: string, recordType: '4' | 'Z', key: string, date: string) {
    return this.boundaryRecords.filter(
      (record) =>
        record.stateFips === stateFips &&
        record.recordType === recordType &&
        record.low <= key &&
        key <= record.high &&
        record.beginDate <= date &&
        date <= record.endDate,
    );
  }

  async rates(stateFips: string, codes: string[], date: string) {
    return this.rateRecords.filter(
      (record) =>
        record.stateFips === stateFips &&
        codes.includes(record.jurisdictionCode) &&
        record.beginDate <= date &&
        date <= record.endDate,
    );
  }
}
