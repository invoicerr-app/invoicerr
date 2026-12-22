import {
  type BackfillLog,
  type BackfillResult,
  nextCiphertext,
  runBackfill,
} from '@/lib/field-encryption/backfill';
import prisma from '@/prisma/prisma.service';

import { COMPANY_BANK_COLUMNS, type CompanyBankDetails } from './company-codec';

type StoredBankDetails = { id: string; iban: string | null; bic: string | null };

/**
 * Encrypts the plaintext bank details and re-encrypts those written with an older data key. Idempotent,
 * so an interrupted run resumes by running again. Each row is written only if it still holds what was
 * read. Does nothing, and reads nothing, when field encryption is off.
 */
export function backfillCompanyBankDetails(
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

  return runBackfill<StoredBankDetails>(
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
}
