import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { initFieldEncryption, resetFieldEncryptionForTests } from '@/lib/field-encryption/boot';
import { countStoredCiphertext } from '@/lib/field-encryption/ciphertext-probe';
import {
  listCompanyPaymentMethods,
  updateCompanyPaymentMethodConfig,
} from '@/modules/documents/payment-methods/persistence';
import prisma from '@/prisma/prisma.service';

import { createTestCompany } from '../documents/__tests__/issuable-client';
import { backfillCompanyBankDetails } from './company-bank-backfill';

const IBAN = 'FR7630006000011234567890189';
const BIC = 'BNPAFRPP';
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

/** What a database dump shows: the row without any codec. */
const dumped = (id: string) =>
  prisma.company.findUniqueOrThrow({ where: { id }, select: { iban: true, bic: true } });

async function bankTransferConfig(companyId: string) {
  const methods = await listCompanyPaymentMethods(companyId);
  return methods.find((method) => method.id === 'bank_transfer')?.config;
}

async function companyWithPlaintextBankDetails(): Promise<string> {
  const { id } = await createTestCompany('Field Encryption');
  created.push(id);
  await prisma.company.update({ where: { id }, data: { iban: IBAN, bic: BIC } });
  return id;
}

afterEach(() => resetFieldEncryptionForTests());
afterAll(async () => {
  await prisma.company.deleteMany({ where: { id: { in: created } } });
});

describe('company bank details against Postgres', () => {
  it('changes nothing with field encryption off', async () => {
    const id = await companyWithPlaintextBankDetails();
    await expect(backfillCompanyBankDetails(quiet, [id])).resolves.toEqual({
      updated: 0,
      skipped: 0,
      failed: 0,
    });
    expect(await dumped(id)).toEqual({ iban: IBAN, bic: BIC });
  });

  it('backfills, stays readable, is idempotent and rotates to a new data key', async () => {
    const id = await companyWithPlaintextBankDetails();
    await enable('k1');

    expect((await backfillCompanyBankDetails(quiet, [id])).updated).toBe(1);
    const first = await dumped(id);
    expect(first.iban).toMatch(/^v1\.k1\./);
    expect(first.bic).toMatch(/^v1\.k1\./);
    expect(await bankTransferConfig(id)).toEqual({ iban: IBAN, bic: BIC });
    expect(
      await countStoredCiphertext([
        { table: 'Company', column: 'iban' },
        { table: 'Company', column: 'notYetMigrated' },
      ]),
    ).toBeGreaterThan(0);

    expect((await backfillCompanyBankDetails(quiet, [id])).updated).toBe(0);

    await enable('k2');
    const messages: string[] = [];
    const record = (message: string) => void messages.push(message);
    expect((await backfillCompanyBankDetails({ log: record, warn: record }, [id])).updated).toBe(1);
    expect(messages.join('\n')).toMatch(/data key\(s\) k1/);
    expect((await dumped(id)).iban).toMatch(/^v1\.k2\./);
    expect(await bankTransferConfig(id)).toEqual({ iban: IBAN, bic: BIC });
  });

  it('encrypts what the payment method settings write', async () => {
    const { id } = await createTestCompany('Field Encryption Write');
    created.push(id);
    await enable('k1');

    await updateCompanyPaymentMethodConfig(id, 'bank_transfer', { config: { iban: IBAN, bic: BIC } });

    expect((await dumped(id)).iban).toMatch(/^v1\.k1\./);
    expect(await bankTransferConfig(id)).toEqual({ iban: IBAN, bic: BIC });
  });
});
