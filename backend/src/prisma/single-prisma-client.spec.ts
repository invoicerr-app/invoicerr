import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Every `PrismaPg` adapter owns a pg pool, and every Prisma client needs one. Only `prisma.service.ts` sizes its pool from
 * `DATABASE_POOL_MAX`; any other `new PrismaClient(` or `new PrismaPg(` in the runtime code opens a second pool with
 * pg's defaults, which multiplies the connections each replica holds on Postgres.
 */
const SRC = join(__dirname, '..');
const ALLOWED = ['prisma/prisma.service.ts'];

function runtimeSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === '__mocks__' || entry.name === 'test' ? [] : runtimeSources(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('Prisma client and pg adapter', () => {
  it('are constructed in prisma.service.ts only', () => {
    const constructing = runtimeSources(SRC)
      .filter((file) => /new (PrismaClient|PrismaPg)\s*\(/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file).split('\\').join('/'));

    expect(constructing).toEqual(ALLOWED);
  });
});
