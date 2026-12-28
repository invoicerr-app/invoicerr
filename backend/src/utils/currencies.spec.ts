import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { BadRequestException } from '@nestjs/common';

import { Currency } from '../../prisma/generated/prisma/client';
import {
  assertCurrencyInForce,
  assertRateCurrency,
  CURRENCY_CODES,
  RETIRED_CURRENCY_CODES,
  WITHDRAWN_CURRENCY_CODES,
} from './currencies';

/** ISO 4217 list one (codes in force), published by SIX on 2026-09-17. */
const ISO_4217_LIST_ONE = `
AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD
CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL
GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW
KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD
NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP
SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS
VED VES VND VUV WST XAD XAF XAG XAU XBA XBB XBC XBD XCD XCG XDR XOF XPD XPF XPT XSU XTS XUA XXX YER
ZAR ZMW ZWG
`;
const ISO_4217_IN_FORCE = ISO_4217_LIST_ONE.trim().split(/\s+/);

/** Accepted by the API and offered on documents, but not by the company and client screens. */
const NOT_ON_SETTINGS_SCREENS = ['CLF', 'XAG', 'XAU', 'XDR', 'XPD', 'XPT'];

const screenSource = readFileSync(
  join(__dirname, '../../../frontend/src/lib/constants/currencies.tsx'),
  'utf8',
);
const [screenMap, screenRetired] = screenSource.split('export const retiredCurrencyCodes');
// Every key of the map, whatever its shape: the screen offers all of them.
const screenCodes = [...screenMap.matchAll(/^ {2}(?:"([^"]+)"|([^\s:"]+)): \{/gm)].map(
  (match) => match[1] ?? match[2],
);
const screenRetiredCodes = [...screenRetired.matchAll(/"([A-Z]{3})"/g)].map((match) => match[1]);
const screenWithdrawnCodes = [
  ...readFileSync(
    join(__dirname, '../../../frontend/src/lib/constants/withdrawn-currencies.ts'),
    'utf8',
  ).matchAll(/^ {2}([A-Z]{3}):/gm),
].map((match) => match[1]);

describe('currencies', () => {
  it('only offers codes ISO 4217 has in force', () => {
    expect(CURRENCY_CODES.filter((code) => !ISO_4217_IN_FORCE.includes(code))).toEqual([]);
  });

  it('retires only codes ISO 4217 does not have in force', () => {
    expect(RETIRED_CURRENCY_CODES.filter((code) => ISO_4217_IN_FORCE.includes(code))).toEqual([]);
  });

  it('keeps every retired code in the enum, for the rows that hold it', () => {
    expect(RETIRED_CURRENCY_CODES.filter((code) => !(code in Currency))).toEqual([]);
  });

  it('offers the replacements of the withdrawn codes', () => {
    expect(CURRENCY_CODES).toEqual(
      expect.arrayContaining(['BYN', 'MRU', 'SLE', 'SSP', 'STN', 'VED', 'VES', 'XCG', 'ZWG']),
    );
  });

  it('offers the same codes on screen', () => {
    expect([...screenCodes].sort()).toEqual(
      CURRENCY_CODES.filter((code) => !NOT_ON_SETTINGS_SCREENS.includes(code)).sort(),
    );
  });

  it('names the same retired codes on screen', () => {
    expect([...screenRetiredCodes].sort()).toEqual([...RETIRED_CURRENCY_CODES].sort());
  });

  it('names every withdrawn code on the exchange rate screen', () => {
    expect([...screenWithdrawnCodes].sort()).toEqual([...WITHDRAWN_CURRENCY_CODES].sort());
  });

  it('takes a withdrawn code on an exchange rate, never one ISO 4217 did not have', () => {
    for (const code of ['BGN', 'HRK', 'EUR']) {
      expect(() => assertRateCurrency(code)).not.toThrow();
    }
    for (const code of ['BTC', 'GGP', 'IMP', 'JEP', 'XNO']) {
      expect(() => assertRateCurrency(code)).toThrow(BadRequestException);
    }
  });

  it('refuses a retired or unknown code', () => {
    for (const code of ['BTC', 'HRK', 'XNO', 'eur']) {
      expect(() => assertCurrencyInForce(code)).toThrow(BadRequestException);
    }
  });

  it('accepts a code in force, an empty value and the value already stored', () => {
    expect(() => assertCurrencyInForce('EUR')).not.toThrow();
    expect(() => assertCurrencyInForce('')).not.toThrow();
    expect(() => assertCurrencyInForce(undefined)).not.toThrow();
    expect(() => assertCurrencyInForce('HRK', 'HRK')).not.toThrow();
  });
});
