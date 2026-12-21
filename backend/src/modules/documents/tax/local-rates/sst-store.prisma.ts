/**
 * The production `SstStore`: the SST rate and boundary rows `npm run sales-tax:import-sst` loads into
 * Postgres. Empty tables answer nothing, so an instance that never imported the files keeps the state
 * base rate on every invoice.
 */
import prisma from '@/prisma/prisma.service';
import { SstBoundaryRecord, SstJurisdictionRef, SstRateRecord } from './sst-files';
import { SstStore } from './sst-lookup';

/** A ZIP area rarely holds more than a handful of overlapping rows; this bounds a corrupt import. */
const MAX_BOUNDARY_ROWS = 50;

export const prismaSstStore: SstStore = {
  async boundaries(stateFips, recordType, key, date): Promise<SstBoundaryRecord[]> {
    const rows = await prisma.sstBoundary.findMany({
      where: {
        stateFips,
        recordType,
        low: { lte: key },
        high: { gte: key },
        beginDate: { lte: date },
        endDate: { gte: date },
      },
      orderBy: { low: 'desc' },
      take: MAX_BOUNDARY_ROWS,
    });
    return rows.map((row) => ({
      stateFips: row.stateFips,
      recordType: row.recordType as '4' | 'Z',
      low: row.low,
      high: row.high,
      beginDate: row.beginDate,
      endDate: row.endDate,
      jurisdictions: row.jurisdictions as unknown as SstJurisdictionRef[],
    }));
  },

  async rates(stateFips, codes, date): Promise<SstRateRecord[]> {
    if (codes.length === 0) return [];
    return prisma.sstRate.findMany({
      where: {
        stateFips,
        jurisdictionCode: { in: codes },
        beginDate: { lte: date },
        endDate: { gte: date },
      },
      select: {
        stateFips: true,
        jurisdictionType: true,
        jurisdictionCode: true,
        intrastateRate: true,
        interstateRate: true,
        beginDate: true,
        endDate: true,
      },
    });
  },
};
