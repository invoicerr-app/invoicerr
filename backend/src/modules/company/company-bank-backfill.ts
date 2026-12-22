import {
  type BackfillLog,
  type BackfillResult,
  nextCiphertext,
  runBackfill,
} from '@/lib/field-encryption/backfill';
import { ENCRYPTED_COLUMNS, getFieldCipher } from '@/lib/field-encryption/boot';
import { listStoredCiphertextKeyIds } from '@/lib/field-encryption/ciphertext-probe';
import type { FieldCipher } from '@/lib/field-encryption/field-cipher';
import prisma from '@/prisma/prisma.service';

import { COMPANY_BANK_COLUMNS, type CompanyBankDetails } from './company-codec';

type StoredBankDetails = { id: string; iban: string | null; bic: string | null };

/** Says which data keys the stored values still need, so an old one is not removed too early. */
async function logKeyUsage(cipher: FieldCipher, log: BackfillLog): Promise<void> {
  const used = await listStoredCiphertextKeyIds(ENCRYPTED_COLUMNS);
  const old = cipher.keyIds.filter((id) => id !== cipher.currentKeyId);
  const stillUsed = old.filter((id) => used.includes(id));
  const unused = old.filter((id) => !used.includes(id));
  if (stillUsed.length > 0) {
    log.warn(`Data key(s) ${stillUsed.join(', ')} still encrypt stored values: keep them in FIELD_KEYS.`);
  }
  if (unused.length > 0) {
    log.log(
      `No stored value uses data key(s) ${unused.join(', ')}. Remove them from FIELD_KEYS only once every process runs with the new current key and no kept backup was written with them.`,
    );
  }
}

/**
 * Encrypts the plaintext bank details and re-encrypts those written with an older data key. Idempotent,
 * so an interrupted run resumes by running again. Each row is written only if it still holds what was
 * read. Does nothing, and reads nothing, when field encryption is off.
 */
export async function backfillCompanyBankDetails(
  log: BackfillLog = console,
  onlyCompanyIds?: string[],
): Promise<BackfillResult> {
  const findBatch = (after: string | undefined, take: number) =>
    prisma.company.findMany({
      where: {
        OR: [{ iban: { not: null } }, { bic: { not: null } }],
        id: { ...(after ? { gt: after } : {}), ...(onlyCompanyIds ? { in: onlyCompanyIds } : {}) },
      },
      select: { id: true, iban: true, bic: true },
      orderBy: { id: 'asc' },
      take,
    });

  const result = await runBackfill<StoredBankDetails>(
    {
      model: 'Company',
      subject: 'company bank details',
      noun: 'bank detail',
      findBatch,
      updateRow: async (cipher, row) => {
        const data: CompanyBankDetails = {};
        for (const column of COMPANY_BANK_COLUMNS) {
          const value = row[column];
          const location = { model: 'Company', column, id: row.id };
          const next = value ? nextCiphertext(cipher, location, value) : undefined;
          if (next !== undefined) data[column] = next;
        }
        if (Object.keys(data).length === 0) return null;
        return prisma.company.updateMany({ where: { id: row.id, iban: row.iban, bic: row.bic }, data });
      },
    },
    log,
  );
  const cipher = getFieldCipher();
  if (cipher) await logKeyUsage(cipher, log);
  return result;
}
