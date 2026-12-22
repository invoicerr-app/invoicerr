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

  it.each([
    ['a numeric country code', { countryCode: 123 }, 'countryCode'],
    ['a numeric currency', { currency: 978 }, 'currency'],
    ['a numeric legacy email', { contactEmail: 5 }, 'contactEmail'],
    ['a numeric legacy phone', { contactPhone: 5 }, 'contactPhone'],
    ['a numeric name', { name: 5 }, 'name'],
    ['a numeric first name', { contactFirstname: 5 }, 'contactFirstname'],
    ['a numeric contact email', { contacts: [{ email: 5 }] }, 'contacts.email'],
    ['a numeric contact name', { contacts: [{ firstName: 5 }] }, 'contacts.firstName'],
    ['contacts that are not a list', { contacts: 'x' }, 'contacts'],
    ['a contact that is not an object', { contacts: [null] }, 'contacts'],
  ])('refuses %s', (_label, data, field) => {
    // Cast: these are the shapes the DTO type forbids and an unvalidated request still sends.
    const input = data as unknown as Parameters<typeof assertClientValuesValid>[0];
    const call = () => assertClientValuesValid(input);
    expect(call).toThrow(BadRequestException);
    expect(call).toThrow(field);
  });

  it('reads null contacts as an empty list', () => {
    const data = { contacts: null, contactEmail: 'ignored' } as unknown as Parameters<
      typeof assertClientValuesValid
    >[0];
    expect(() => assertClientValuesValid(data)).not.toThrow();
  });

  it('accepts known codes, a valid address and empty optional values', () => {
    expect(() =>
      assertClientValuesValid({ currency: 'EUR', countryCode: 'fr', contactEmail: 'a@example.com' }),
    ).not.toThrow();
    expect(() => assertClientValuesValid({ countryCode: '', contacts: [{ email: '  ' }] })).not.toThrow();
  });
});
