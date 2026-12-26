import prisma from '@/prisma/prisma.service';

import {
  ciphertextCountSql,
  ciphertextKeyIdsSql,
  type EncryptedColumn,
  type PlaintextCount,
  plaintextCountSql,
} from './boot';

/**
 * A column that does not exist yet (a worker started before the API ran the migrations of a new database)
 * cannot hold ciphertext and is left out.
 */
async function existingColumns(columns: readonly EncryptedColumn[]): Promise<EncryptedColumn[]> {
  const existing = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`;
  const present = new Set(existing.map((row) => `${row.table_name}.${row.column_name}`));
  return columns.filter(({ table, column }) => present.has(`${table}.${column}`));
}

/** Counts stored field ciphertext in the given columns. */
export async function countStoredCiphertext(columns: readonly EncryptedColumn[]): Promise<number> {
  const probed = await existingColumns(columns);
  if (probed.length === 0) return 0;
  const rows = await prisma.$queryRawUnsafe<{ count: number }[]>(ciphertextCountSql(probed));
  return rows.reduce((sum, row) => sum + Number(row.count), 0);
}

/** Lists the data key ids of the stored field ciphertext in the given columns. */
export async function listStoredCiphertextKeyIds(columns: readonly EncryptedColumn[]): Promise<string[]> {
  const probed = await existingColumns(columns);
  if (probed.length === 0) return [];
  const rows = await prisma.$queryRawUnsafe<{ key_id: string }[]>(ciphertextKeyIdsSql(probed));
  return rows.map((row) => row.key_id).sort();
}

/** Counts the values of the given columns still in clear text, per table. */
export async function countStoredPlaintext(columns: readonly EncryptedColumn[]): Promise<PlaintextCount[]> {
  const probed = await existingColumns(columns);
  if (probed.length === 0) return [];
  const rows = await prisma.$queryRawUnsafe<{ table_name: string; count: number }[]>(
    plaintextCountSql(probed),
  );
  const perTable = new Map<string, number>();
  for (const { table_name, count } of rows) {
    perTable.set(table_name, (perTable.get(table_name) ?? 0) + Number(count));
  }
  return [...perTable].map(([table, count]) => ({ table, count }));
}
