/** Runs against the real Postgres of the backend test job (migrations applied). */
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { initFieldEncryption, resetFieldEncryptionForTests } from '@/lib/field-encryption/boot';
import prisma from '@/prisma/prisma.service';

import { createTestCompany } from '../../documents/__tests__/issuable-client';
import { backfillClientContacts } from './client-contact-backfill';
import { contactEmailWhere, contactSearchWhere, decryptContact } from './client-contact-codec';
import { writeClientContacts } from './client-contacts';

const CONTACT = { firstName: 'Ada', lastName: 'Lovelace', email: 'Ada@example.com', phone: '+33100000000' };
const created: string[] = [];
const keys: Record<string, Buffer> = {
  'wrapped-k1': randomBytes(32),
  'wrapped-k2': randomBytes(32),
  'wrapped-index': randomBytes(32),
};
const quiet = { log: () => {}, warn: () => {} };

async function enable(currentKeyId: 'k1' | 'k2') {
  await initFieldEncryption({
    env: {
      FIELD_ENCRYPTION_ENABLED: 'true',
      OKMS_ENDPOINT: 'https://kms.example.test/api/okms-id',
      OKMS_SERVICE_KEY_ID: 'svc',
      OKMS_CERT_PATH: '/certs/okms.crt',
      OKMS_KEY_PATH: '/certs/okms.key',
      FIELD_KEYS: 'k1:wrapped-k1,k2:wrapped-k2',
      FIELD_KEY_CURRENT: currentKeyId,
      BLIND_INDEX_KEY: 'wrapped-index',
      ALLOW_PLAINTEXT_READ: 'true',
    },
    fileExists: () => true,
    createKms: () => ({ unwrapDataKey: async (wrapped) => Buffer.from(keys[wrapped]) }),
    log: quiet,
  });
}

async function clientWithContact(): Promise<{ companyId: string; clientId: string }> {
  const { id: companyId } = await createTestCompany('Contact Encryption');
  created.push(companyId);
  const client = await prisma.client.create({
    data: { companyId, name: 'Analytical Engines', country: 'France' },
  });
  await prisma.$transaction((tx) => writeClientContacts(tx, companyId, client.id, {}, [CONTACT]));
  return { companyId, clientId: client.id };
}

/** What a database dump shows: the row without any codec. */
const dumped = (clientId: string) => prisma.clientContact.findFirstOrThrow({ where: { clientId } });

afterEach(() => resetFieldEncryptionForTests());
afterAll(async () => {
  await prisma.company.deleteMany({ where: { id: { in: created } } });
});

describe('client contacts against Postgres', () => {
  it('changes nothing with field encryption off', async () => {
    const { companyId, clientId } = await clientWithContact();
    await expect(backfillClientContacts(quiet, [companyId])).resolves.toEqual({
      updated: 0,
      skipped: 0,
      failed: 0,
    });
    expect(await dumped(clientId)).toMatchObject({ ...CONTACT, emailIdx: null });
  });

  it('backfills, stays searchable, is idempotent and rotates to a new data key', async () => {
    const { companyId, clientId } = await clientWithContact();
    const before = await dumped(clientId);
    await enable('k1');

    expect((await backfillClientContacts(quiet, [companyId])).updated).toBe(1);
    const row = await dumped(clientId);
    for (const value of [row.firstName, row.lastName, row.email, row.phone]) {
      expect(value).toMatch(/^v1\.k1\./);
    }
    expect(row.updatedAt).toEqual(before.updatedAt);
    expect(decryptContact(row)).toMatchObject(CONTACT);

    const byEmail = contactEmailWhere(companyId, { equals: 'ada@EXAMPLE.com' });
    await expect(prisma.clientContact.count({ where: { AND: [{ clientId }, byEmail] } })).resolves.toBe(1);
    const found = await prisma.client.findMany({
      where: { companyId, OR: await contactSearchWhere(companyId, 'Lovel') },
    });
    expect(found.map((client) => client.id)).toEqual([clientId]);

    expect((await backfillClientContacts(quiet, [companyId])).updated).toBe(0);

    await enable('k2');
    expect((await backfillClientContacts(quiet, [companyId])).updated).toBe(1);
    expect((await dumped(clientId)).email).toMatch(/^v1\.k2\./);
  });

  it('encrypts what a contact write stores', async () => {
    await enable('k1');
    const { clientId } = await clientWithContact();
    const row = await dumped(clientId);
    expect(row.email).toMatch(/^v1\.k1\./);
    expect(row.emailIdx).not.toBeNull();
    expect(decryptContact(row)).toMatchObject(CONTACT);
  });
});
