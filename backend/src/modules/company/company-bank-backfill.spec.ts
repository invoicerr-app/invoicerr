import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { quietLog as quiet, rotatingTestEncryption } from '@/lib/field-encryption/__tests__/test-encryption';
import { resetFieldEncryptionForTests } from '@/lib/field-encryption/boot';
import { countStoredCiphertext, countStoredPlaintext } from '@/lib/field-encryption/ciphertext-probe';
import { logKeyUsage } from '@/lib/field-encryption/key-usage';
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
const enable = rotatingTestEncryption();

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
    const [plaintext] = await countStoredPlaintext([
      { table: 'Company', column: 'iban' },
      { table: 'Company', column: 'bic' },
    ]);
    expect(plaintext.table).toBe('Company');
    expect(plaintext.count).toBeGreaterThanOrEqual(2);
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
    expect((await backfillCompanyBankDetails(quiet, [id])).updated).toBe(1);
    await logKeyUsage({ log: record, warn: record });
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
