import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import prisma from '@/prisma/prisma.service';

const MIGRATION = join(
  __dirname,
  '../../../../prisma/migrations/20261225100000_vat_regime_simplified_to_quarterly/migration.sql',
);

const companyIds: string[] = [];

/** Runs the migration on this spec's rows only, so parallel specs sharing the database are untouched. */
async function migrate() {
  const ids = companyIds.map((id) => `'${id}'`).join(', ');
  const sql = readFileSync(MIGRATION, 'utf-8').replace('WHERE ', `WHERE "id" IN (${ids}) AND `);
  await prisma.$executeRawUnsafe(sql);
}

async function createCompany(reportingProfile?: Record<string, string>) {
  const stamp = `vat-regime-migration-${Date.now()}-${companyIds.length}`;
  const company = await prisma.company.create({
    data: {
      name: stamp,
      address: stamp,
      postalCode: stamp,
      city: stamp,
      country: stamp,
      phone: stamp,
      foundedAt: new Date(0),
      email: `${stamp}@example.com`,
      reportingProfile,
    },
  });
  companyIds.push(company.id);
  return company.id;
}

async function profileOf(id: string): Promise<unknown> {
  return (await prisma.company.findUniqueOrThrow({ where: { id } })).reportingProfile;
}

describe('migration 20261225100000_vat_regime_simplified_to_quarterly', () => {
  afterAll(async () => {
    await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  });

  it('moves a simplified company to quarterly, leaves every other answer and row, and can run twice', async () => {
    const simplified = await createCompany({
      sizeCategory: 'SME',
      vatRegime: 'SIMPLIFIED',
      vatDebitsOption: 'EXERCISED',
    });
    const monthly = await createCompany({ vatRegime: 'REAL_MONTHLY' });
    const unanswered = await createCompany();
    const algerian = await createCompany({ taxRegime: 'SIMPLIFIED' });
    const expected = [
      { sizeCategory: 'SME', vatRegime: 'REAL_QUARTERLY', vatDebitsOption: 'EXERCISED' },
      { vatRegime: 'REAL_MONTHLY' },
      null,
      { taxRegime: 'SIMPLIFIED' },
    ];
    const profiles = () => Promise.all([simplified, monthly, unanswered, algerian].map(profileOf));

    await migrate();
    expect(await profiles()).toEqual(expected);

    await migrate();
    expect(await profiles()).toEqual(expected);
  });
});
