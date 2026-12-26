import { BadRequestException } from '@nestjs/common';

import { assertAddressFormat } from './address-format';
import { assertValidAddressFormat } from './schema';

describe('assertAddressFormat', () => {
  it.each([
    [{ postalCode: 'ABCDE' }, 'postal code'],
    [{ postalCode: '1' }, 'postal code'],
    [{ state: 'ZZ' }, 'state'],
    [{ state: 'Narnia' }, 'state'],
  ])('refuses %o in the United States', (address, message) => {
    const call = () => assertAddressFormat(address, 'US');
    expect(call).toThrow(BadRequestException);
    expect(call).toThrow(message);
  });

  it('accepts a valid address, empty values and a country given by name', () => {
    expect(() => assertAddressFormat({ postalCode: ' 57104-1234 ', state: 'sd' }, 'us')).not.toThrow();
    expect(() => assertAddressFormat({ postalCode: '', state: null }, 'US')).not.toThrow();
    expect(() => assertAddressFormat({ state: 'ZZ' }, 'United States')).toThrow(BadRequestException);
  });

  it('leaves a country without address rules alone', () => {
    expect(() => assertAddressFormat({ postalCode: 'ABCDE', state: 'Narnia' }, 'FR')).not.toThrow();
    expect(() => assertAddressFormat({ postalCode: 'ABCDE' }, undefined)).not.toThrow();
  });

  it('refuses an unanchored pattern or an empty subdivision list', () => {
    const postalCode = { pattern: '^x$', example: 'x' };
    expect(() =>
      assertValidAddressFormat(
        { countryCode: 'ZZ', postalCode: { pattern: 'x', example: 'x' }, subdivisions: ['A'] },
        'zz',
      ),
    ).toThrow('anchored');
    expect(() => assertValidAddressFormat({ countryCode: 'ZZ', postalCode, subdivisions: [] }, 'zz')).toThrow(
      'subdivisions',
    );
  });
});
