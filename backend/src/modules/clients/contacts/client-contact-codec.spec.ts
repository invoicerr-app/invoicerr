import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { enableTestEncryption as enable } from '@/lib/field-encryption/__tests__/test-encryption';
import { resetFieldEncryptionForTests } from '@/lib/field-encryption/boot';
import { FieldDecryptionError, isFieldCiphertext } from '@/lib/field-encryption/field-cipher';

import {
  contactEmailWhere,
  contactSearchWhere,
  decryptClient,
  decryptContact,
  newContactData,
} from './client-contact-codec';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@/prisma/prisma.service', () => ({ default: { clientContact: { findMany } } }));

const CONTACT = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: null };

afterEach(() => resetFieldEncryptionForTests());

describe('client contact codec', () => {
  it('writes and reads exactly the given values with field encryption off', () => {
    expect(newContactData('c1', CONTACT)).toBe(CONTACT);
    expect(decryptContact({ id: 'k', ...CONTACT, emailIdx: null })).toEqual({ id: 'k', ...CONTACT });
    expect(contactEmailWhere('c1', { equals: 'ada@example.com' })).toEqual({
      email: { equals: 'ada@example.com', mode: 'insensitive' },
    });
  });

  it('encrypts a contact, indexes its email per company and reads it back', async () => {
    await enable();
    const stored = newContactData('c1', CONTACT);
    expect([stored.firstName, stored.lastName, stored.email].every(isFieldCiphertext)).toBe(true);
    expect(stored.phone).toBeNull();
    expect(stored.emailIdx).toMatch(/^[0-9a-f]{64}$/);
    expect(newContactData('c1', { email: ' ADA@example.com' }).emailIdx).toBe(stored.emailIdx);
    expect(newContactData('c2', { email: 'ada@example.com' }).emailIdx).not.toBe(stored.emailIdx);
    expect(decryptClient({ contacts: [stored] }).contacts).toEqual([{ id: stored.id, ...CONTACT }]);
  });

  it('searches encrypted contacts case-insensitively', async () => {
    await enable();
    findMany.mockResolvedValue([{ ...newContactData('c1', CONTACT), clientId: 'client-1' }]);
    expect(await contactSearchWhere('c1', 'LOVE')).toEqual([{ id: { in: ['client-1'] } }]);
  });

  it('searches only the requested columns of encrypted contacts', async () => {
    await enable();
    const contact = { ...CONTACT, phone: '+33612345678' };
    findMany.mockResolvedValue([{ ...newContactData('c1', contact), clientId: 'client-1' }]);
    const columns = ['firstName', 'lastName', 'email'] as const;
    expect(await contactSearchWhere('c1', 'lovelace', columns)).toEqual([{ id: { in: ['client-1'] } }]);
    expect(await contactSearchWhere('c1', '612345', columns)).toEqual([{ id: { in: [] } }]);
  });

  it('rejects a value moved to another row, a stored ciphertext as input and plaintext', async () => {
    await enable();
    const stored = newContactData('c1', CONTACT);
    expect(() => decryptContact({ ...stored, id: 'other' })).toThrow();
    expect(() => newContactData('c1', { email: stored.email })).toThrow('encrypted value');
    expect(() => decryptContact({ id: 'k', ...CONTACT })).toThrow(FieldDecryptionError);
  });
});

/**
 * A read that returns contacts without the codec would serve ciphertext as data. This scans the sources
 * for contact reads and writes and requires the file to use the codec.
 *
 * It is a coarse guard, checked per file: a file with one decrypted read and another forgotten one still
 * passes, so each new read needs reviewing.
 */
describe('client contact codec coverage', () => {
  const src = join(__dirname, '..', '..', '..');
  const NO_CONTACT_ROW: Record<string, string> = {
    'modules/documents/formats/party-snapshot.ts': 'only takes rows the caller has already read',
  };
  const CODEC = 'modules/clients/contacts/client-contact-codec.ts';
  const ACCESS = /\bcontacts\s*:\s*(?:true\b|\{|CONTACTS_INCLUDE)|\.clientContact\./;

  it('finds no contact access outside the codec', () => {
    const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.includes('__tests__'))
      .map((file) => relative(src, join(src, file)))
      .filter((file) => file !== CODEC && !(file in NO_CONTACT_ROW))
      .filter((file) => {
        const source = readFileSync(join(src, file), 'utf8');
        return ACCESS.test(source) && !source.includes('client-contact-codec');
      });
    expect(offenders).toEqual([]);
  });
});
