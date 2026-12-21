import prisma from '@/prisma/prisma.service';

import { ciphertextCountSql, type EncryptedColumn } from './boot';

/**
 * Counts stored field ciphertext in the given columns. A column that does not exist yet (a worker started
 * before the API ran the migrations of a new database) cannot hold any and is left out.
 */
export async function countStoredCiphertext(columns: readonly EncryptedColumn[]): Promise<number> {
  const existing = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`;
  const present = new Set(existing.map((row) => `${row.table_name}.${row.column_name}`));
  const probed = columns.filter(({ table, column }) => present.has(`${table}.${column}`));
  if (probed.length === 0) return 0;
  const rows = await prisma.$queryRawUnsafe<{ count: number }[]>(ciphertextCountSql(probed));
  return rows.reduce((sum, row) => sum + Number(row.count), 0);
}
