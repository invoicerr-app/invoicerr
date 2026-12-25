import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

import { getFieldCipher, isPlaintextForced, isPlaintextReadAllowed } from '@/lib/field-encryption/boot';
import {
  companyIndexScope,
  type FieldCipher,
  FieldDecryptionError,
  isFieldCiphertext,
} from '@/lib/field-encryption/field-cipher';
import prisma from '@/prisma/prisma.service';

import type { Prisma } from '../../../../prisma/generated/prisma/client';

/**
 * Field encryption codec of the `ClientContact` model, group 2 of the design. Every write of these columns
 * goes through `encryptContact` and every read through `decryptContact` or `decryptClient`.
 */
export const CONTACT_COLUMNS = ['firstName', 'lastName', 'email', 'phone'] as const;

export type ContactColumn = (typeof CONTACT_COLUMNS)[number];

export type ContactValues = Partial<Record<ContactColumn, string | null>>;

/** Blind index of a contact email, scoped to one company. */
export function contactEmailIndex(cipher: FieldCipher, companyId: string, email: string): string {
  return cipher.blindIndex(email, companyIndexScope(companyId, 'ClientContact', 'email'));
}

/**
 * Encrypts the contact values bound to one row id, and indexes the email. `undefined`, null and '' are
 * kept. A value that is already ciphertext is refused.
 */
export function encryptContact<T extends ContactValues>(
  companyId: string,
  contactId: string,
  values: T,
): T & { emailIdx?: string | null } {
  for (const column of CONTACT_COLUMNS) {
    if (isFieldCiphertext(values[column])) {
      throw new BadRequestException(`Contact ${column} holds an encrypted value. Enter it again.`);
    }
  }
  const cipher = getFieldCipher();
  if (!cipher) return values;
  const encrypted: ContactValues = {};
  for (const column of CONTACT_COLUMNS) {
    const value = values[column];
    if (value) {
      encrypted[column] = cipher.encrypt(value, { model: 'ClientContact', column, id: contactId });
    }
  }
  return { ...values, ...encrypted, emailIdx: indexOfWrittenEmail(cipher, companyId, values.email) };
}

/** `undefined` leaves the stored index untouched, an emptied email clears it. */
function indexOfWrittenEmail(
  cipher: FieldCipher,
  companyId: string,
  email: string | null | undefined,
): string | null | undefined {
  if (email === undefined) return undefined;
  return email ? contactEmailIndex(cipher, companyId, email) : null;
}

/**
 * The create data of a new contact. The ciphertext is bound to the row id, so the id is chosen here when
 * encryption is on; the database default applies when it is off.
 */
export function newContactData<T extends ContactValues>(
  companyId: string,
  values: T,
): T & { id?: string; emailIdx?: string | null } {
  if (!getFieldCipher()) return encryptContact(companyId, '', values);
  const id = randomUUID();
  return { ...encryptContact(companyId, id, values), id };
}

/**
 * Decrypts one contact row and drops its blind index. The row must carry its `id` when it holds
 * ciphertext. Without a cipher, stored ciphertext is an error, except under forced plaintext where it
 * reads as empty.
 */
export function decryptContact<T extends object>(row: T): T {
  const cipher = getFieldCipher();
  const source = row as ContactValues & { id?: string; emailIdx?: unknown };
  const result: Record<string, unknown> = { ...source };
  delete result.emailIdx;
  for (const column of CONTACT_COLUMNS) {
    const value = source[column];
    if (value) result[column] = readContactValue(cipher, value, column, source.id);
  }
  return result as T;
}

function readContactValue(
  cipher: FieldCipher | null,
  value: string,
  column: ContactColumn,
  id: string | undefined,
): string | null {
  const location = `ClientContact.${column}.${id}`;
  if (!isFieldCiphertext(value)) {
    if (cipher && !isPlaintextReadAllowed()) {
      throw new FieldDecryptionError(
        `${location} holds plaintext while field encryption is enabled. Set ALLOW_PLAINTEXT_READ=true until the backfill has finished.`,
      );
    }
    return value;
  }
  if (cipher) {
    if (!id) throw new FieldDecryptionError(`${location}: the row id was not selected.`);
    return cipher.decrypt(value, { model: 'ClientContact', column, id });
  }
  if (isPlaintextForced()) return null;
  throw new FieldDecryptionError(
    `${location} is encrypted and field encryption is not enabled on this process. Enable it with the same keys on every api and worker process.`,
  );
}

/** Decrypts the `contacts` relation of a client row. */
export function decryptClient<T extends { contacts?: object[] | null } | null | undefined>(client: T): T {
  if (!client?.contacts) return client;
  return { ...client, contacts: client.contacts.map((contact) => decryptContact(contact)) };
}

/** The `where` on a contact's email, case-insensitive like the plaintext comparison it replaces. */
export function contactEmailWhere(
  companyId: string,
  email: { equals: string } | { in: string[] },
): Prisma.ClientContactWhereInput {
  const plaintext: Prisma.ClientContactWhereInput = { email: { ...email, mode: 'insensitive' } };
  const cipher = getFieldCipher();
  if (!cipher) return plaintext;
  const values = 'in' in email ? email.in : [email.equals];
  const indexed: Prisma.ClientContactWhereInput = {
    emailIdx: { in: values.map((value) => contactEmailIndex(cipher, companyId, value)) },
  };
  return isPlaintextReadAllowed() ? { OR: [indexed, plaintext] } : indexed;
}

/**
 * The client filter matching a case-insensitive substring of one of the contact `columns`.
 * Ciphertext cannot be searched in SQL, so with encryption on the company's contacts are decrypted and
 * filtered in memory.
 */
export async function contactSearchWhere(
  companyId: string,
  query: string,
  columns: readonly ContactColumn[] = CONTACT_COLUMNS,
): Promise<Prisma.ClientWhereInput[]> {
  if (!getFieldCipher()) {
    return columns.map((column) => ({
      contacts: { some: { [column]: { contains: query, mode: 'insensitive' } } },
    }));
  }
  const contacts = await prisma.clientContact.findMany({
    where: { client: { companyId } },
    select: { id: true, clientId: true, firstName: true, lastName: true, email: true, phone: true },
  });
  const needle = query.toLowerCase();
  const clientIds = new Set<string>();
  for (const contact of contacts) {
    const clear = decryptContact(contact);
    if (columns.some((column) => clear[column]?.toLowerCase().includes(needle))) {
      clientIds.add(contact.clientId);
    }
  }
  return [{ id: { in: [...clientIds] } }];
}
