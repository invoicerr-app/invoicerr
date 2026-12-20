/**
 * Reads a directory of SST rate and boundary files and replaces, state by state, the rows held in
 * Postgres. The files are downloaded by the operator from the SST governing board's public page;
 * nothing here reaches the network. A state is replaced in one transaction, so a failed import leaves
 * its previous rows in place.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import prisma from '@/prisma/prisma.service';
import { Prisma } from '../../../../../prisma/generated/prisma/client';
import { parseSstBoundaryLine, parseSstRateLine, SstBoundaryRecord, SstRateRecord } from './sst-files';

const CHUNK = 5_000;

export interface SstStateFiles {
  rates: SstRateRecord[];
  boundaries: SstBoundaryRecord[];
}

function parseLines<T>(text: string, parse: (line: string, n: number) => T | undefined): T[] {
  const out: T[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const record = parse(line, index + 1);
    if (record) out.push(record);
  });
  return out;
}

/**
 * Groups the files of `dir` by state. The board names them after the state's postal abbreviation
 * followed by `R` (rates) or `B` (boundaries) and the release period; the state they belong to is
 * read from the rows themselves, never from the name.
 */
export function readSstDirectory(dir: string): Map<string, SstStateFiles> {
  const byState = new Map<string, SstStateFiles>();
  const entry = (fips: string) => {
    let files = byState.get(fips);
    if (!files) {
      files = { rates: [], boundaries: [] };
      byState.set(fips, files);
    }
    return files;
  };
  for (const name of readdirSync(dir).sort()) {
    if (!/\.(csv|txt)$/i.test(name)) continue;
    const kind = name.charAt(2).toUpperCase();
    const text = readFileSync(join(dir, name), 'utf8');
    if (kind === 'R') {
      for (const record of parseLines(text, parseSstRateLine)) entry(record.stateFips).rates.push(record);
    } else if (kind === 'B') {
      for (const record of parseLines(text, parseSstBoundaryLine)) {
        entry(record.stateFips).boundaries.push(record);
      }
    }
  }
  return byState;
}

/** Replaces one state's rows. A state with only one of its two files is refused, not half-loaded. */
export async function replaceSstState(stateFips: string, files: SstStateFiles): Promise<void> {
  if (files.rates.length === 0 || files.boundaries.length === 0) {
    throw new Error(`State ${stateFips}: both a rate file and a boundary file are required.`);
  }
  await prisma.$transaction(
    async (tx) => {
      await tx.sstBoundary.deleteMany({ where: { stateFips } });
      await tx.sstRate.deleteMany({ where: { stateFips } });
      for (let i = 0; i < files.rates.length; i += CHUNK) {
        await tx.sstRate.createMany({ data: files.rates.slice(i, i + CHUNK) });
      }
      for (let i = 0; i < files.boundaries.length; i += CHUNK) {
        await tx.sstBoundary.createMany({
          data: files.boundaries.slice(i, i + CHUNK).map((record) => ({
            ...record,
            jurisdictions: record.jurisdictions as unknown as Prisma.InputJsonValue,
          })),
        });
      }
    },
    { timeout: 10 * 60_000 },
  );
}
