/**
 * Upgrade tripwire for the multi-company migrations on an instance that has rows but no company.
 *
 * Releases before the multi-company schema accepted clients, api keys and invitation codes with no
 * Company row at all (through the public API at any release, and through the interface before the
 * onboarding dialog). `20260705120200_enforce_multi_company_constraints` sets their `companyId` to
 * NOT NULL, so the backfill before it must attach them to something, or `migrate deploy` fails at
 * boot and the instance cannot start after the upgrade.
 *
 * Same throwaway-database discipline as `migration-client-contacts.spec.ts` (read its header):
 * a dedicated database, an admin connection on `/postgres`, a scratch copy of `prisma/` driven by its
 * own config file under `BACKEND_ROOT`, gated on `MIGRATION_FRESH_TESTS=1`.
 *
 * 1. Orphan rows: deploy every migration before the backfill, insert a user, a client, an api key and
 *    an invitation code with no company, then deploy the real chain and check that every row now
 *    belongs to one placeholder company the user owns.
 * 2. Already migrated: deploy the whole chain with the backfill as it was first released, then
 *    deploy the real chain on top. Instances that ran the original file must keep booting.
 *
 * Run locally:
 *   cd backend && MIGRATION_FRESH_TESTS=1 npx vitest run src/prisma/migration-multi-company-orphans.spec.ts
 */

import { vi } from 'vitest';

import 'dotenv/config';

import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from 'pg';

const migrationFreshTestsEnabled = process.env.MIGRATION_FRESH_TESTS === '1';
const describeGated = migrationFreshTestsEnabled ? describe : describe.skip;

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const BACKEND_ROOT = join(__dirname, '..', '..');
const BACKFILL = '20260705120100_backfill_multi_company_data';
const THROWAWAY_DB_PREFIX = 'invoicerr_migration_mc_orphans_';

// The backfill as first released: a no-op when no Company row exists.
const ORIGINAL_BACKFILL_SQL = `DO $$
DECLARE
  canonical_company_id TEXT;
BEGIN
  SELECT "id" INTO canonical_company_id FROM "Company" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1;

  IF canonical_company_id IS NOT NULL THEN
    INSERT INTO "user_company" ("id", "userId", "companyId", "role", "createdAt")
    SELECT gen_random_uuid()::text, u."id", canonical_company_id, 'OWNER', now()
    FROM "user" u
    ON CONFLICT ("userId", "companyId") DO NOTHING;

    UPDATE "api_key" SET "companyId" = canonical_company_id WHERE "companyId" IS NULL;
    UPDATE "invitation_code" SET "companyId" = canonical_company_id WHERE "companyId" IS NULL;
    UPDATE "Client" SET "companyId" = canonical_company_id WHERE "companyId" IS NULL;
  END IF;
END $$;
`;

function assertThrowawayName(name: string): asserts name is string {
  if (!name.startsWith(THROWAWAY_DB_PREFIX) || !/^[a-z0-9_]+$/i.test(name)) {
    throw new Error(`refusing to operate on database "${name}": missing the "${THROWAWAY_DB_PREFIX}" prefix.`);
  }
}

function withDatabase(base: URL, database: string): string {
  const url = new URL(base.toString());
  url.pathname = `/${database}`;
  url.search = '';
  return url.toString();
}

describeGated('multi-company migrations on an instance with rows but no company', () => {
  let adminClient: Client | undefined;
  let baseUrl: URL;
  const scratchDirs: string[] = [];
  const configPaths: string[] = [];
  const databases: string[] = [];

  async function freshDatabase(suffix: string): Promise<string> {
    const name = `${THROWAWAY_DB_PREFIX}${suffix}_${process.pid}`;
    assertThrowawayName(name);
    await adminClient?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminClient?.query(`CREATE DATABASE "${name}"`);
    databases.push(name);
    return withDatabase(baseUrl, name);
  }

  // A scratch copy of prisma/ shaped by `shape`, and a config file pointing at it. The config lives
  // under BACKEND_ROOT so that its `import 'prisma/config'` resolves this project's node_modules.
  function scratchConfig(tag: string, shape: (migrationsDir: string) => void): string {
    const dir = mkdtempSync(join(tmpdir(), `invoicerr-mc-orphans-${tag}-`));
    scratchDirs.push(dir);
    cpSync(join(BACKEND_ROOT, 'prisma'), dir, { recursive: true });
    shape(join(dir, 'migrations'));
    const configPath = join(BACKEND_ROOT, `.migration-mc-orphans-${tag}-config-${process.pid}.ts`);
    configPaths.push(configPath);
    writeFileSync(
      configPath,
      [
        "import { defineConfig, env } from 'prisma/config';",
        'export default defineConfig({',
        `  schema: '${join(dir, 'schema.prisma')}',`,
        `  migrations: { path: '${join(dir, 'migrations')}' },`,
        "  datasource: { url: env('DATABASE_URL') },",
        '});',
        '',
      ].join('\n'),
    );
    return configPath;
  }

  function deploy(databaseUrl: string, configPath?: string) {
    execFileSync('npx', ['prisma', 'migrate', 'deploy', ...(configPath ? ['--config', configPath] : [])], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
  }

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('MIGRATION_FRESH_TESTS=1 requires DATABASE_URL.');
    }
    baseUrl = new URL(process.env.DATABASE_URL);
    adminClient = new Client({ connectionString: withDatabase(baseUrl, 'postgres') });
    await adminClient.connect();
  });

  afterAll(async () => {
    try {
      for (const name of databases) {
        assertThrowawayName(name);
        await adminClient?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }
    } finally {
      await adminClient?.end();
      for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true });
      for (const path of configPaths) rmSync(path, { force: true });
    }
  });

  it('attaches orphan clients, api keys and invitation codes to a placeholder company the users own', async () => {
    const url = await freshDatabase('orphans');
    const beforeBackfill = scratchConfig('before', (migrations) => {
      for (const name of readdirSync(migrations)) {
        if (/^\d{14}_/.test(name) && name >= BACKFILL) {
          rmSync(join(migrations, name), { recursive: true, force: true });
        }
      }
    });
    deploy(url, beforeBackfill);

    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      await db.query(
        `INSERT INTO "user" (id, firstname, lastname, email, "emailVerified", "updatedAt")
         VALUES ('mc-user', 'Upgrade', 'Test', 'upgrade@example.com', true, now())`,
      );
      await db.query(
        `INSERT INTO "Client" (id, name, address, "postalCode", city, country)
         VALUES ('mc-client', 'Orphan Client SA', '1 rue de la Paix', '75002', 'Paris', 'France')`,
      );
      await db.query(
        `INSERT INTO "api_key" (id, name, "keyPrefix", "keyHash", "userId")
         VALUES ('mc-key', 'integration', 'inv_', 'mc-hash', 'mc-user')`,
      );
      await db.query(
        `INSERT INTO "invitation_code" (id, code, "createdById") VALUES ('mc-invite', 'MC-CODE', 'mc-user')`,
      );
    } finally {
      await db.end();
    }

    deploy(url);

    const after = new Client({ connectionString: url });
    await after.connect();
    try {
      const companies = await after.query<{ id: string; name: string }>(`SELECT id, name FROM "Company"`);
      expect(companies.rows).toHaveLength(1);
      const companyId = companies.rows[0].id;

      const client = await after.query(`SELECT "companyId" FROM "Client" WHERE id = 'mc-client'`);
      expect(client.rows).toEqual([{ companyId }]);
      const key = await after.query(`SELECT "companyId" FROM "api_key" WHERE id = 'mc-key'`);
      expect(key.rows).toEqual([{ companyId }]);
      const invite = await after.query(`SELECT "companyId" FROM "invitation_code" WHERE id = 'mc-invite'`);
      expect(invite.rows).toEqual([{ companyId }]);

      const membership = await after.query(`SELECT "userId", "companyId", role::text FROM "user_company"`);
      expect(membership.rows).toEqual([{ userId: 'mc-user', companyId, role: 'OWNER' }]);
    } finally {
      await after.end();
    }
  });

  it('creates no company on an instance with nothing to attach', async () => {
    const url = await freshDatabase('empty');
    deploy(url);
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      const { rows } = await db.query(`SELECT count(*)::int AS n FROM "Company"`);
      expect(rows).toEqual([{ n: 0 }]);
    } finally {
      await db.end();
    }
  });

  it('keeps deploying on a database that already ran the backfill as first released', async () => {
    const url = await freshDatabase('released');
    const asReleased = scratchConfig('released', (migrations) => {
      writeFileSync(join(migrations, BACKFILL, 'migration.sql'), ORIGINAL_BACKFILL_SQL);
    });
    deploy(url, asReleased);
    expect(() => deploy(url)).not.toThrow();
  });
});
