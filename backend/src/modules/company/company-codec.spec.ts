import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { initFieldEncryption, resetFieldEncryptionForTests } from '@/lib/field-encryption/boot';
import { FieldDecryptionError, isFieldCiphertext } from '@/lib/field-encryption/field-cipher';

import { decryptCompany, encryptCompanyBankDetails } from './company-codec';

const IBAN = 'FR7630006000011234567890189';

async function enable(extra: Record<string, string> = {}) {
  await initFieldEncryption({
    env: {
      FIELD_ENCRYPTION_ENABLED: 'true',
      OKMS_ENDPOINT: 'https://kms.example.test/api/okms-id',
      OKMS_SERVICE_KEY_ID: 'svc',
      OKMS_CERT_PATH: '/certs/okms.crt',
      OKMS_KEY_PATH: '/certs/okms.key',
      FIELD_KEYS: 'k1:wrapped-k1',
      FIELD_KEY_CURRENT: 'k1',
      BLIND_INDEX_KEY: 'wrapped-index',
      ...extra,
    },
    fileExists: () => true,
    createKms: () => ({ unwrapDataKey: async () => randomBytes(32) }),
    log: { log: () => {}, warn: () => {} },
  });
}

afterEach(() => resetFieldEncryptionForTests());

describe('company codec with field encryption off', () => {
  it('returns its input unchanged', () => {
    const details = { iban: IBAN, bic: null };
    expect(encryptCompanyBankDetails('c1', details)).toBe(details);
    expect(decryptCompany('c1', details)).toBe(details);
    expect(decryptCompany('c1', null)).toBeNull();
  });

  it('refuses to write or read a stored ciphertext', async () => {
    await enable();
    const { iban } = encryptCompanyBankDetails('c1', { iban: IBAN });
    resetFieldEncryptionForTests();
    expect(() => encryptCompanyBankDetails('c1', { iban })).toThrow(/encrypted value/);
    expect(() => decryptCompany('c1', { iban })).toThrow(FieldDecryptionError);
  });

  it('reads a stored ciphertext as empty under forced plaintext', async () => {
    await enable();
    const { iban } = encryptCompanyBankDetails('c1', { iban: IBAN });
    await initFieldEncryption({
      env: { FIELD_ENCRYPTION_FORCE_PLAINTEXT: 'true' },
      log: { log: () => {}, warn: () => {} },
    });
    expect(decryptCompany('c1', { iban, bic: 'BNPAFRPP' })).toEqual({ iban: null, bic: 'BNPAFRPP' });
    expect(() => encryptCompanyBankDetails('c1', { iban })).toThrow(/encrypted value/);
  });
});

describe('company codec with field encryption on', () => {
  it('round-trips the bank details and leaves the other columns alone', async () => {
    await enable();
    const stored = encryptCompanyBankDetails('c1', { iban: IBAN, bic: 'BNPAFRPP', name: 'Acme' });
    expect(isFieldCiphertext(stored.iban)).toBe(true);
    expect(isFieldCiphertext(stored.bic)).toBe(true);
    expect(stored.name).toBe('Acme');
    expect(decryptCompany('c1', stored)).toEqual({ iban: IBAN, bic: 'BNPAFRPP', name: 'Acme' });
  });

  it('refuses to encrypt a value twice', async () => {
    await enable();
    const stored = encryptCompanyBankDetails('c1', { iban: IBAN });
    expect(() => encryptCompanyBankDetails('c1', stored)).toThrow(/encrypted value/);
  });

  it('keeps absent, null and empty values', async () => {
    await enable();
    expect(encryptCompanyBankDetails('c1', { iban: null, bic: '' })).toEqual({ iban: null, bic: '' });
    expect(encryptCompanyBankDetails('c1', {})).toEqual({});
  });

  it('refuses a ciphertext moved to another row or column', async () => {
    await enable();
    const { iban } = encryptCompanyBankDetails('c1', { iban: IBAN });
    expect(() => decryptCompany('c2', { iban })).toThrow(FieldDecryptionError);
    expect(() => decryptCompany('c1', { bic: iban })).toThrow(FieldDecryptionError);
  });

  it('reads plaintext only inside the migration window', async () => {
    await enable();
    expect(() => decryptCompany('c1', { iban: IBAN })).toThrow(/ALLOW_PLAINTEXT_READ/);
    await enable({ ALLOW_PLAINTEXT_READ: 'true' });
    expect(decryptCompany('c1', { iban: IBAN })).toEqual({ iban: IBAN });
  });
});

/**
 * A read that returns the bank columns without the codec would serve ciphertext as data. This scans the
 * sources for `company` queries with no `select` (or one naming the bank columns) and requires the file
 * to use the codec, unless it is listed here as never exposing the returned row.
 */
describe('company codec coverage', () => {
  const src = join(__dirname, '..', '..');
  const ROW_NEVER_EXPOSED: Record<string, string> = {
    'modules/billing/founder-preorder.ts': 'updateMany returns a count',
    'modules/companies/companies.service.ts': 'updateMany returns a count',
    'modules/company/branding/branding.service.ts': 'only the branding columns are returned',
    'modules/company/mail-settings/company-mail-settings.service.ts': 'the updated row is discarded',
    'modules/documents/actions/company-email-templates.ts': 'the updated row is discarded',
  };
  const QUERY = /\b(?:prisma|tx)\.company\s*\.\s*(?:find\w+|update\w*|create\w*|upsert)\(/g;

  function exposesBankColumns(source: string): boolean {
    for (const match of source.matchAll(QUERY)) {
      let end = match.index + match[0].length;
      for (let depth = 1; depth > 0 && end < source.length; end++) {
        if (source[end] === '(') depth++;
        if (source[end] === ')') depth--;
      }
      const args = source.slice(match.index + match[0].length, end);
      if (!/\bselect\s*:/.test(args) || /\b(?:iban|bic)\s*:/.test(args)) return true;
    }
    return /\bcompany\s*:\s*true\b/.test(source);
  }

  it('finds no query returning the bank columns outside the codec', () => {
    const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.includes('__tests__'))
      .map((file) => relative(src, join(src, file)))
      .filter((file) => !(file in ROW_NEVER_EXPOSED))
      .filter((file) => {
        const source = readFileSync(join(src, file), 'utf8');
        return exposesBankColumns(source) && !source.includes('company-codec');
      });
    expect(offenders).toEqual([]);
  });
});
