import { getFieldCipher, isPlaintextReadAllowed } from '@/lib/field-encryption/boot';
import { FieldDecryptionError, isFieldCiphertext } from '@/lib/field-encryption/field-cipher';

/**
 * Field encryption codec of the `Company` model, group 1 of the design: the bank details. Every write of
 * these columns goes through `encryptCompanyBankDetails` and every read that uses them or returns a whole
 * row goes through `decryptCompany`. With field encryption off, both return their input unchanged.
 */
export const COMPANY_BANK_COLUMNS = ['iban', 'bic'] as const;

export type CompanyBankColumn = (typeof COMPANY_BANK_COLUMNS)[number];

export type CompanyBankDetails = Partial<Record<CompanyBankColumn, string | null>>;

/** Encrypts the bank details present in `details` for one company. `undefined`, null and '' are kept. */
export function encryptCompanyBankDetails<T extends CompanyBankDetails>(companyId: string, details: T): T {
  const cipher = getFieldCipher();
  if (!cipher) return details;
  const encrypted: CompanyBankDetails = {};
  for (const column of COMPANY_BANK_COLUMNS) {
    const value = details[column];
    if (value) encrypted[column] = cipher.encrypt(value, { model: 'Company', column, id: companyId });
  }
  return { ...details, ...encrypted };
}

/**
 * Decrypts the bank details of a company row. `companyId` is the row id the ciphertext is bound to. A
 * plaintext value is refused once encryption is on, unless the migration window is open.
 */
export function decryptCompany<T extends object | null | undefined>(companyId: string, row: T): T {
  const cipher = getFieldCipher();
  if (!cipher || !row) return row;
  const source = row as CompanyBankDetails;
  const decrypted: CompanyBankDetails = {};
  for (const column of COMPANY_BANK_COLUMNS) {
    const value = source[column];
    if (!value) continue;
    if (isFieldCiphertext(value)) {
      decrypted[column] = cipher.decrypt(value, { model: 'Company', column, id: companyId });
    } else if (!isPlaintextReadAllowed()) {
      throw new FieldDecryptionError(
        `Company.${column}.${companyId} holds plaintext while field encryption is enabled. Set ALLOW_PLAINTEXT_READ=true until the backfill has finished.`,
      );
    }
  }
  return { ...row, ...decrypted };
}
