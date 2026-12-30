import { documentKindOf } from './document-kind';

describe('documentKindOf', () => {
  it.each(['380', '384', '386', '389', '393', '471', '472', '473', '500', '501'])(
    'reads %s as an invoice',
    (code) => expect(documentKindOf(code)).toBe('invoice'),
  );

  it.each(['261', '262', '381', '396', '502', '503'])('reads %s as a credit note', (code) => {
    expect(documentKindOf(code)).toBe('credit-note');
    expect(documentKindOf(code, 'Invoice')).toBe('credit-note');
  });

  it('never reads an unknown code as an invoice', () => {
    expect(documentKindOf('999')).toBeUndefined();
    expect(documentKindOf('999', 'Invoice')).toBeUndefined();
  });

  it('falls back to the UBL root when there is no code', () => {
    expect(documentKindOf(undefined, 'Invoice')).toBe('invoice');
    expect(documentKindOf(undefined, 'CreditNote')).toBe('credit-note');
    expect(documentKindOf(undefined)).toBeUndefined();
  });
});
