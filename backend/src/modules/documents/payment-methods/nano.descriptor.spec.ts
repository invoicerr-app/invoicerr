import { isNanoAddress, minorToRaw, nanoPaymentMethod } from './nano.descriptor';

// Address of the all-zero seed, index 0, from the Nano documentation.
const ADDRESS = 'nano_3i1aq1cchnmbn9x5rsbap8b15akfh7wj7pwskuzi7ahz8oq6cobd99d4r3b7';

describe('nanoPaymentMethod', () => {
  it('prints the configured address', () => {
    const result = nanoPaymentMethod.present({ config: { address: ADDRESS } });
    expect(result).toEqual({
      id: 'nano',
      label: 'Nano (XNO)',
      lines: [`Nano address: ${ADDRESS}`],
      link: undefined,
    });
  });

  it('builds a nano: link with the amount in raw for an XNO document', () => {
    const result = nanoPaymentMethod.present({
      config: { address: ADDRESS },
      amountMinor: 1250,
      currency: 'XNO',
      reference: 'INV-2026-0001',
    });
    // 12.50 XNO = 12.5 * 10^30 raw
    expect(result.link).toBe(`nano:${ADDRESS}?amount=125${'0'.repeat(29)}`);
  });

  it('builds no link for a document in another currency — that amount is not an XNO amount', () => {
    const result = nanoPaymentMethod.present({
      config: { address: ADDRESS },
      amountMinor: 1250,
      currency: 'EUR',
    });
    expect(result.lines).toEqual([`Nano address: ${ADDRESS}`]);
    expect(result.link).toBeUndefined();
  });

  it('builds no link without a positive amount', () => {
    for (const amountMinor of [0, -100]) {
      const result = nanoPaymentMethod.present({
        config: { address: ADDRESS },
        amountMinor,
        currency: 'XNO',
      });
      expect(result.link).toBeUndefined();
    }
  });

  it('builds no link for an address of the wrong shape, but still prints what was entered', () => {
    const result = nanoPaymentMethod.present({
      config: { address: 'nano_123' },
      amountMinor: 1250,
      currency: 'XNO',
    });
    expect(result.lines).toEqual(['Nano address: nano_123']);
    expect(result.link).toBeUndefined();
  });

  it('lowercases an address typed in capitals in the link', () => {
    const result = nanoPaymentMethod.present({
      config: { address: ` ${ADDRESS.toUpperCase()} ` },
      amountMinor: 100,
      currency: 'xno',
    });
    expect(result.link).toBe(`nano:${ADDRESS}?amount=1${'0'.repeat(30)}`);
  });
});

describe('isNanoAddress', () => {
  it('accepts nano_ and legacy xrb_ addresses', () => {
    expect(isNanoAddress(ADDRESS)).toBe(true);
    expect(isNanoAddress(ADDRESS.replace('nano_', 'xrb_'))).toBe(true);
  });

  it('refuses the wrong length, alphabet or prefix', () => {
    expect(isNanoAddress(ADDRESS.slice(0, -1))).toBe(false);
    expect(isNanoAddress(`${ADDRESS}1`)).toBe(false);
    // 0, 2, l and v are not in Nano's base32 alphabet
    expect(isNanoAddress(`${ADDRESS.slice(0, -1)}0`)).toBe(false);
    expect(isNanoAddress(`${ADDRESS.slice(0, -1)}l`)).toBe(false);
    expect(isNanoAddress(`nano_5${ADDRESS.slice(6)}`)).toBe(false);
    expect(isNanoAddress(`ban_${ADDRESS.slice(5)}`)).toBe(false);
  });
});

describe('minorToRaw', () => {
  it('converts exactly, with no floating point', () => {
    expect(minorToRaw(1, 'XNO')).toBe(`1${'0'.repeat(28)}`);
    expect(minorToRaw(100, 'XNO')).toBe(`1${'0'.repeat(30)}`);
    expect(minorToRaw(123456, 'XNO')).toBe(`123456${'0'.repeat(28)}`);
  });
});
