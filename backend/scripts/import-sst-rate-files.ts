/**
 * `npm run sales-tax:import-sst -- <directory>`: loads the Streamlined Sales Tax rate and boundary
 * files found in that directory, replacing each state's previous rows. Download the files from
 * https://www.streamlinedsalestax.org/quick-links/r-b-files (free, refreshed quarterly) and unzip
 * them into one directory first. Exits non-zero when nothing was imported.
 */
import 'dotenv/config';

import { readSstDirectory, replaceSstState } from '../src/modules/documents/tax/local-rates/sst-import';
import prisma from '../src/prisma/prisma.service';

async function main(): Promise<number> {
  const dir = (process.argv[2] ?? '').trim();
  if (dir === '') {
    console.error('Usage: npm run sales-tax:import-sst -- <directory>');
    return 2;
  }
  const byState = readSstDirectory(dir);
  if (byState.size === 0) {
    console.error('No SST rate or boundary file found in that directory.');
    return 1;
  }
  for (const [stateFips, files] of byState) {
    await replaceSstState(stateFips, files);
    console.log(`State ${stateFips}: ${files.rates.length} rates, ${files.boundaries.length} boundaries.`);
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
