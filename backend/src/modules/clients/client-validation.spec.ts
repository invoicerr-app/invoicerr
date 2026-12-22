import { BadRequestException } from '@nestjs/common';

import { assertClientValuesValid } from './client-validation';

describe('assertClientValuesValid', () => {
  it.each([
    ['an unknown currency', { currency: 'XXX' }],
    ['an unknown country code', { countryCode: 'ZZ' }],
    ['a malformed legacy email', { contactEmail: 'not-an-email' }],
    ['a malformed contact email', { contacts: [{ email: 'not-an-email' }] }],
  ])('refuses %s', (_label, data) => {
    expect(() => assertClientValuesValid(data)).toThrow(BadRequestException);
  });

  it('accepts known codes, a valid address and empty optional values', () => {
    expect(() =>
      assertClientValuesValid({ currency: 'EUR', countryCode: 'fr', contactEmail: 'a@example.com' }),
    ).not.toThrow();
    expect(() => assertClientValuesValid({ countryCode: '', contacts: [{ email: '  ' }] })).not.toThrow();
  });
});
