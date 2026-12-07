import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findDestructive } from './check.mjs';

const reasons = (sql) => findDestructive(sql).map((f) => f.reason);

test('expand-only migrations pass', () => {
  const sql = `
    -- CreateTable
    CREATE TABLE "Thing" ("id" TEXT NOT NULL, "n" INTEGER NOT NULL DEFAULT 0, CONSTRAINT "Thing_pkey" PRIMARY KEY ("id"));
    ALTER TABLE "Client" ADD COLUMN "nickname" TEXT, ADD COLUMN "score" DECIMAL(10,2) NOT NULL DEFAULT 0;
    ALTER TABLE "Client" ADD CONSTRAINT "Client_x_fkey" FOREIGN KEY ("x") REFERENCES "X"("id") ON DELETE CASCADE;
    ALTER TABLE "Client" ALTER COLUMN "nickname" DROP NOT NULL;
    ALTER TABLE "Client" RENAME CONSTRAINT "a" TO "b";
    ALTER INDEX "old_idx" RENAME TO "new_idx";
    ALTER TYPE "Status" ADD VALUE 'ARCHIVED';
    CREATE INDEX "Client_n_idx" ON "Client"("n");
    UPDATE "Client" SET "note" = 'drop table rename column' WHERE "note" IS NOT NULL;
  `;
  assert.deepEqual(reasons(sql), []);
});

test('dropping a table or columns is flagged', () => {
  const sql = `ALTER TABLE "company_subscription" DROP COLUMN "polarCustomerId",
DROP COLUMN "polarSubscriptionId";
DROP TABLE "polar_webhook_event";`;
  assert.deepEqual(reasons(sql), ['drops a column', 'drops a column', 'drops a table']);
});

test('renames are flagged, constraint and index renames are not', () => {
  assert.deepEqual(reasons('ALTER TABLE "s" RENAME COLUMN "lastPolarFactAt" TO "lastBillingFactAt";'), [
    'renames a column',
  ]);
  assert.deepEqual(reasons('ALTER TABLE "s" RENAME TO "t";'), ['renames a table']);
  assert.deepEqual(reasons('ALTER TYPE "Status" RENAME TO "Status_old";'), ['renames a type or one of its values']);
  assert.deepEqual(reasons('ALTER TABLE "s" RENAME CONSTRAINT "a_pkey" TO "b_pkey";'), []);
});

test('tightening a column is flagged', () => {
  assert.deepEqual(reasons('ALTER TABLE "c" ALTER COLUMN "email" SET NOT NULL;'), ['makes an existing column NOT NULL']);
  assert.deepEqual(reasons('ALTER TABLE "c" ALTER COLUMN "n" SET DATA TYPE BIGINT;'), ["changes a column's type"]);
  assert.deepEqual(reasons('ALTER TABLE "c" ADD COLUMN "tenant" TEXT NOT NULL;'), [
    'adds a NOT NULL column without a default',
  ]);
  assert.deepEqual(reasons('ALTER TABLE "c" ADD COLUMN "seq" SERIAL NOT NULL;'), []);
  assert.deepEqual(reasons('DROP TYPE "Old";'), ['drops a type']);
});

test('comments do not count', () => {
  assert.deepEqual(reasons('-- DROP TABLE "x";\n/* ALTER TABLE "y" DROP COLUMN "z"; */ SELECT 1;'), []);
});
