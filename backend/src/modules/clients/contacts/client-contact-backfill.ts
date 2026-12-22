import { getFieldCipher } from '@/lib/field-encryption/boot';
import { type FieldCipher, isFieldCiphertext } from '@/lib/field-encryption/field-cipher';
import prisma from '@/prisma/prisma.service';

import { CONTACT_COLUMNS, contactEmailIndex, type ContactValues } from './client-contact-codec';

const BATCH_SIZE = 200;

export interface BackfillLog {
  log(message: string): void;
  warn(message: string): void;
}

export interface ClientContactBackfillResult {
  /** Rows encrypted, moved to the current data key or re-indexed. */
  updated: number;
  /** Rows changed by someone else between the read and the write. Retried at the next boot. */
  skipped: number;
  /** Rows whose stored value could not be decrypted. */
  failed: number;
}

type ContactRow = Record<ContactColumn, string | null> & { emailIdx: string | null };
type ContactColumn = (typeof CONTACT_COLUMNS)[number];

/** The columns of one row that are not up to date. */
function changes(cipher: FieldCipher, companyId: string, id: string, row: ContactRow) {
  const data: ContactValues & { emailIdx?: string | null } = {};
  for (const column of CONTACT_COLUMNS) {
    const value = row[column];
    if (!value) continue;
    const location = { model: 'ClientContact', column, id };
    if (!isFieldCiphertext(value)) data[column] = cipher.encrypt(value, location);
    else if (cipher.needsRotation(value)) data[column] = cipher.reEncrypt(value, location);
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
export async function backfillClientContacts(
  log: BackfillLog = console,
  onlyCompanyIds?: string[],
): Promise<ClientContactBackfillResult> {
  const result: ClientContactBackfillResult = { updated: 0, skipped: 0, failed: 0 };
  const cipher = getFieldCipher();
  if (!cipher) return result;

  let after: string | undefined;
  for (;;) {
    const rows = await prisma.clientContact.findMany({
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
      take: BATCH_SIZE,
    });
    for (const row of rows) {
      try {
        const data = changes(cipher, row.client.companyId, row.id, row);
        if (Object.keys(data).length === 0) continue;
        const { count } = await prisma.clientContact.updateMany({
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
        if (count > 0) result.updated += 1;
        else result.skipped += 1;
      } catch (err) {
        result.failed += 1;
        log.warn(`Field encryption backfill of ClientContact ${row.id} failed: ${(err as Error).message}`);
      }
    }
    if (rows.length < BATCH_SIZE) break;
    after = rows[rows.length - 1].id;
  }

  const summary = `Field encryption backfill of client contacts: ${result.updated} row(s) updated, ${result.skipped} skipped, ${result.failed} failed`;
  if (result.skipped || result.failed) {
    log.warn(`${summary}. Keep ALLOW_PLAINTEXT_READ and restart to run it again.`);
  } else {
    log.log(`${summary}. No plaintext client contact is left.`);
  }
  return result;
}
