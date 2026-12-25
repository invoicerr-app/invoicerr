import { BankStatementFormat } from '../../../../prisma/generated/prisma/client';
import { withoutAlreadyImported } from './already-imported';

const line = {
  date: new Date('2026-08-15'),
  amountMinor: -4590,
  label: 'CB CAFE',
  reference: null,
  raw: {},
};

describe('withoutAlreadyImported', () => {
  it('drops a line an earlier statement holds', () => {
    const imported = [{ ...line, format: BankStatementFormat.CSV }];
    expect(withoutAlreadyImported([line], imported, BankStatementFormat.CSV)).toEqual([]);
  });

  it('counts occurrences: one of two identical lines is still new', () => {
    const imported = [{ ...line, format: BankStatementFormat.CSV }];
    expect(withoutAlreadyImported([line, line], imported, BankStatementFormat.CSV)).toEqual([line]);
  });

  it('matches OFX lines on FITID even when the label changed', () => {
    const imported = [{ ...line, reference: 'F1', label: 'Pending', format: BankStatementFormat.OFX }];
    const parsed = [
      { ...line, reference: 'F1' },
      { ...line, reference: 'F2' },
    ];
    expect(withoutAlreadyImported(parsed, imported, BankStatementFormat.OFX)).toEqual([parsed[1]]);
  });
});
