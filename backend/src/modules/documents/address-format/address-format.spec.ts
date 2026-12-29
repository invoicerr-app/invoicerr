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

  it.each([
    ['AA', '34001'],
    ['AE', '09001'],
    ['AP', '96201'],
    ['aa', '34001-1234'],
    ['ae', '09001'],
    ['ap', '96201'],
  ])('accepts US military postal state code %s with ZIP %s', (state, postalCode) => {
    expect(() => assertAddressFormat({ postalCode, state }, 'US')).not.toThrow();
    expect(() => assertAddressFormat({ postalCode, state }, 'United States')).not.toThrow();
  });

  it('leaves a country without address rules alone', () => {
    expect(() => assertAddressFormat({ postalCode: 'ABCDE', state: 'Narnia' }, 'FR')).not.toThrow();
    expect(() => assertAddressFormat({ postalCode: 'ABCDE' }, undefined)).not.toThrow();
  });

  it('refuses an unanchored pattern or an empty subdivision list', () => {
    function load(pattern: string, subdivisions: string[]) {
      const postalCode = { pattern, example: 'x' };
      return () => assertValidAddressFormat({ countryCode: 'ZZ', postalCode, subdivisions }, 'zz');
    }

    expect(load('x', ['A'])).toThrow('anchored');
    expect(load('^x$', [])).toThrow('subdivisions');
  });
});
