import {
  type BackfillLog,
  type BackfillResult,
  nextCiphertext,
  runBackfill,
} from '@/lib/field-encryption/backfill';
import { type FieldCipher, isFieldCiphertext } from '@/lib/field-encryption/field-cipher';
import prisma from '@/prisma/prisma.service';

import { CONTACT_COLUMNS, contactEmailIndex, type ContactValues } from './client-contact-codec';

type ContactRow = Record<ContactColumn, string | null> & { emailIdx: string | null };
type ContactColumn = (typeof CONTACT_COLUMNS)[number];
type StoredContact = ContactRow & { id: string; updatedAt: Date; client: { companyId: string } };

/** The columns of one row that are not up to date. */
function changes(cipher: FieldCipher, companyId: string, id: string, row: ContactRow) {
  const data: ContactValues & { emailIdx?: string | null } = {};
  for (const column of CONTACT_COLUMNS) {
    const value = row[column];
    if (!value) continue;
    const next = nextCiphertext(cipher, { model: 'ClientContact', column, id }, value);
    if (next !== undefined) data[column] = next;
  }
  const email =
    row.email && isFieldCiphertext(row.email)
      ? cipher.decrypt(row.email, { model: 'ClientContact', column: 'email', id })
      : row.email;
  const emailIdx = email ? contactEmailIndex(cipher, companyId, email) : null;
  if (emailIdx !== row.emailIdx) data.emailIdx = emailIdx;
  return data;
}

/**
 * Encrypts the plaintext contacts, re-encrypts those written with an older data key and fills the email
 * index. Idempotent, so an interrupted run resumes by running again. Each row is written only if it still
 * holds what was read. Does nothing, and reads nothing, when field encryption is off.
 */
export function backfillClientContacts(
  log: BackfillLog = console,
  onlyCompanyIds?: string[],
): Promise<BackfillResult> {
  const findBatch = (after: string | undefined, take: number) =>
    prisma.clientContact.findMany({
      where: {
        id: after ? { gt: after } : undefined,
        client: onlyCompanyIds ? { companyId: { in: onlyCompanyIds } } : undefined,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        emailIdx: true,
        updatedAt: true,
        client: { select: { companyId: true } },
      },
      orderBy: { id: 'asc' },
      take,
    });

  return runBackfill<StoredContact>(
    {
      model: 'ClientContact',
      subject: 'client contacts',
      noun: 'client contact',
      findBatch,
      updateRow: async (cipher, row) => {
        const data = changes(cipher, row.client.companyId, row.id, row);
        if (Object.keys(data).length === 0) return null;
        return prisma.clientContact.updateMany({
          where: {
            id: row.id,
            firstName: row.firstName,
            lastName: row.lastName,
            email: row.email,
            phone: row.phone,
          },
          // The contact itself does not change, so neither does its modification date.
          data: { ...data, updatedAt: row.updatedAt },
        });
      },
    },
    log,
  );
}
