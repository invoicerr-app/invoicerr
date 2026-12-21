/** Runs against the real Postgres of the backend test job (migrations applied). */
import 'dotenv/config';

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import prisma from '@/prisma/prisma.service';
import { byCodeUnit } from '@/lib/compare';

import { detectAndReseedCountryPolicyDrift } from '../country-policy/boot-reseed';
import { CountryPolicyCatalog } from '../country-policy/registry';
import { DocumentActionRuleFact } from '../country-policy/schema';
import { withCatalogRelease } from './catalog-release';
import { CATALOG_FINGERPRINT, CATALOG_REVISION } from './catalog-revision';

const COUNTRY = 'ZZ';
const OLDER = 1_000_000;
const NEWER = OLDER + 1;

function rule(actionId: string, allowed: boolean): DocumentActionRuleFact {
  return {
    typeId: 'invoice',
    actionId,
    allowed,
    provenance: { kind: 'unverified', resolutionNote: 'test fixture' },
  };
}

function catalog(rules: DocumentActionRuleFact[]): CountryPolicyCatalog {
  return new CountryPolicyCatalog([{ countryCode: COUNTRY, documentTypes: ['invoice'], rules }]);
}

const olderCatalog = catalog([rule('send', false)]);
const newerCatalog = catalog([rule('send', true), rule('added', true)]);

function boot(revision: number, files: CountryPolicyCatalog, force = false) {
  const options = { revision, force };
  return withCatalogRelease(prisma, (tx) => detectAndReseedCountryPolicyDrift(tx, files), options);
}

async function storedRules() {
  const rows = await prisma.documentCountryActionRule.findMany({ where: { countryCode: COUNTRY } });
  return rows.map((row) => `${row.actionId}:${row.allowed}`).sort(byCodeUnit);
}

async function cleanUp() {
  await prisma.documentCountryActionRule.deleteMany({ where: { countryCode: COUNTRY } });
  await prisma.catalogRelease.deleteMany();
}

describe('withCatalogRelease', () => {
  beforeEach(cleanUp);
  afterAll(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  it('leaves the rules of a newer catalog untouched when an older one boots afterwards', async () => {
    await boot(NEWER, newerCatalog);

    await expect(boot(OLDER, olderCatalog)).resolves.toEqual({ applied: false, databaseRevision: NEWER });
    await expect(storedRules()).resolves.toEqual(['added:true', 'send:true']);
  });

  it('applies a newer catalog over an older one, and the same revision again', async () => {
    await boot(OLDER, olderCatalog);

    await expect(boot(NEWER, newerCatalog)).resolves.toMatchObject({ applied: true });
    await expect(boot(NEWER, newerCatalog)).resolves.toMatchObject({ applied: true });
    await expect(storedRules()).resolves.toEqual(['added:true', 'send:true']);
  });

  it('applies an older catalog when forced, and records its revision', async () => {
    await boot(NEWER, newerCatalog);

    await boot(OLDER, olderCatalog, true);

    await expect(storedRules()).resolves.toEqual(['send:false']);
    await expect(prisma.catalogRelease.findMany()).resolves.toEqual([{ id: 1, revision: OLDER }]);
  });
});

describe('catalog revision', () => {
  it('is bumped whenever a country file changes', () => {
    const directory = join(__dirname, '../countries/data');
    const hash = createHash('sha256');
    const files = readdirSync(directory).filter((name) => name.endsWith('.json'));
    for (const file of files.sort(byCodeUnit)) {
      hash.update(readFileSync(join(directory, file)));
    }

    expect(
      hash.digest('hex'),
      `A country file changed: set CATALOG_REVISION to ${CATALOG_REVISION + 1} and CATALOG_FINGERPRINT to the received value`,
    ).toBe(CATALOG_FINGERPRINT);
  });
});
