import { BadRequestException } from '@nestjs/common';

import { Currency } from '../../prisma/generated/prisma/client';

/** Once in ISO 4217, since withdrawn. Kept in the enum for the records that already hold them. */
export const WITHDRAWN_CURRENCY_CODES: readonly Currency[] = [
  'ANG',
  'BGN',
  'BYR',
  'CUC',
  'EEK',
  'HRK',
  'LTL',
  'LVL',
  'MRO',
  'MTL',
  'SLL',
  'STD',
  'VEF',
  'ZMK',
  'ZWL',
];

/** Never in ISO 4217. */
export const NON_ISO_CURRENCY_CODES: readonly Currency[] = ['BTC', 'GGP', 'IMP', 'JEP'];

export const RETIRED_CURRENCY_CODES: readonly Currency[] = [
  ...WITHDRAWN_CURRENCY_CODES,
  ...NON_ISO_CURRENCY_CODES,
];

/** The only codes a new choice or a new document may use. */
export const CURRENCY_CODES: Currency[] = Object.values(Currency).filter(
  (code) => !RETIRED_CURRENCY_CODES.includes(code),
);

const IN_FORCE = new Set<string>(CURRENCY_CODES);

export function isCurrencyInForce(code: unknown): code is Currency {
  return typeof code === 'string' && IN_FORCE.has(code);
}

export function notInForceMessage(code: unknown): string {
  return `"${String(code)}" is not a currency in force (ISO 4217). Choose another one.`;
}

/** An empty value and the value already stored pass, so an unrelated edit never forces a change. */
export function assertCurrencyInForce(value: unknown, stored?: string | null): void {
  if (value === undefined || value === null || value === '' || value === stored) return;
  if (!isCurrencyInForce(value)) throw new BadRequestException(notInForceMessage(value));
}

/** A rate converts amounts that already exist, so a withdrawn code stays a valid side of one. */
export function assertRateCurrency(value: unknown): void {
  if (!WITHDRAWN_CURRENCY_CODES.includes(value as Currency)) assertCurrencyInForce(value);
}
