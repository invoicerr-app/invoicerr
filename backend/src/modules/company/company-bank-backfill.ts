import { ENCRYPTED_COLUMNS, getFieldCipher } from '@/lib/field-encryption/boot';
import { listStoredCiphertextKeyIds } from '@/lib/field-encryption/ciphertext-probe';
import { type FieldCipher, isFieldCiphertext } from '@/lib/field-encryption/field-cipher';
import prisma from '@/prisma/prisma.service';

import { COMPANY_BANK_COLUMNS, type CompanyBankDetails } from './company-codec';

const BATCH_SIZE = 200;

export interface BackfillLog {
  log(message: string): void;
  warn(message: string): void;
}

export interface CompanyBankBackfillResult {
  /** Rows whose bank details were encrypted or moved to the current data key. */
  updated: number;
  /** Rows changed by someone else between the read and the write. Retried at the next boot. */
  skipped: number;
  /** Rows whose stored value could not be decrypted. */
  failed: number;
}

/** The new value of one column, or undefined when the stored one is already up to date. */
function nextValue(
  cipher: FieldCipher,
  companyId: string,
  column: string,
  value: string,
): string | undefined {
  const location = { model: 'Company', column, id: companyId };
  if (!isFieldCiphertext(value)) return cipher.encrypt(value, location);
  return cipher.needsRotation(value) ? cipher.reEncrypt(value, location) : undefined;
}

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
): Promise<CompanyBankBackfillResult> {
  const result: CompanyBankBackfillResult = { updated: 0, skipped: 0, failed: 0 };
  const cipher = getFieldCipher();
  if (!cipher) return result;

  let after: string | undefined;
  for (;;) {
    const rows = await prisma.company.findMany({
      where: {
        OR: [{ iban: { not: null } }, { bic: { not: null } }],
        id: { ...(after ? { gt: after } : {}), ...(onlyCompanyIds ? { in: onlyCompanyIds } : {}) },
      },
      select: { id: true, iban: true, bic: true },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
    });
    for (const row of rows) {
      try {
        const data: CompanyBankDetails = {};
        for (const column of COMPANY_BANK_COLUMNS) {
          const value = row[column];
          const next = value ? nextValue(cipher, row.id, column, value) : undefined;
          if (next !== undefined) data[column] = next;
        }
        if (Object.keys(data).length === 0) continue;
        const { count } = await prisma.company.updateMany({
          where: { id: row.id, iban: row.iban, bic: row.bic },
          data,
        });
        if (count > 0) result.updated += 1;
        else result.skipped += 1;
      } catch (err) {
        result.failed += 1;
        log.warn(`Field encryption backfill of Company ${row.id} failed: ${(err as Error).message}`);
      }
    }
    if (rows.length < BATCH_SIZE) break;
    after = rows[rows.length - 1].id;
  }

  const summary = `Field encryption backfill of company bank details: ${result.updated} row(s) updated, ${result.skipped} skipped, ${result.failed} failed`;
  if (result.skipped || result.failed) {
    log.warn(`${summary}. Keep ALLOW_PLAINTEXT_READ and restart to run it again.`);
  } else {
    log.log(`${summary}. No plaintext bank detail is left.`);
  }
  await logKeyUsage(cipher, log);
  return result;
}
