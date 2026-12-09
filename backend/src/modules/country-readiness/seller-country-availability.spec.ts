import { BadRequestException } from '@nestjs/common';

import {
  assertSellerCountryEnabled,
  disabledSellerCountries,
  isSellerCountryDisabled,
  SELLER_COUNTRY_DISABLED_CODE,
  sellerCountryActionRefusal,
} from './seller-country-availability';

describe('seller country availability', () => {
  const original = process.env.DISABLED_SELLER_COUNTRIES;
  afterEach(() => {
    if (original === undefined) delete process.env.DISABLED_SELLER_COUNTRIES;
    else process.env.DISABLED_SELLER_COUNTRIES = original;
  });

  it('offers every country when the setting is unset', () => {
    delete process.env.DISABLED_SELLER_COUNTRIES;

    expect(disabledSellerCountries()).toEqual([]);
    expect(isSellerCountryDisabled('PT')).toBe(false);
    expect(() => assertSellerCountryEnabled('PT')).not.toThrow();
    expect(sellerCountryActionRefusal('PT', 'send')).toBeUndefined();
  });

  it('reads trimmed, upper-cased, deduplicated codes', () => {
    process.env.DISABLED_SELLER_COUNTRIES = ' pt, IT ,,pt';

    expect(disabledSellerCountries()).toEqual(['IT', 'PT']);
  });

  it('refuses a listed country with the SELLER_COUNTRY_DISABLED code, whatever its case', () => {
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';

    let thrown: unknown;
    try {
      assertSellerCountryEnabled('pt');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as BadRequestException).getResponse()).toMatchObject({
      code: SELLER_COUNTRY_DISABLED_CODE,
      message: expect.stringContaining('"PT"'),
    });
  });

  it('leaves a country that is not listed available', () => {
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';

    expect(() => assertSellerCountryEnabled('FR')).not.toThrow();
    expect(sellerCountryActionRefusal('FR', 'send')).toBeUndefined();
  });

  it('refuses issuing actions but keeps read and archive actions for a disabled seller country', () => {
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';

    expect(sellerCountryActionRefusal('PT', 'send')).toMatch(/Issuing documents is not available/);
    expect(sellerCountryActionRefusal('PT', 'save-draft')).toBeDefined();
    expect(sellerCountryActionRefusal('PT', 'duplicate')).toBeDefined();
    expect(sellerCountryActionRefusal('PT', 'download-xml')).toBeUndefined();
    expect(sellerCountryActionRefusal('PT', 'export-accounting')).toBeUndefined();
    expect(sellerCountryActionRefusal('PT', 'record-payment')).toBeUndefined();
  });

  it('never refuses a company whose country could not be resolved on this ground', () => {
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';

    expect(isSellerCountryDisabled('')).toBe(false);
    expect(isSellerCountryDisabled(undefined)).toBe(false);
  });
});
