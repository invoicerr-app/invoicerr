import { einvoiceCodesFor, legalReferenceAt } from './registry';

const REPEALED = /633\/(19)?72|331\/(19)?93|L\. 7\/2000|L\. 190\/2014/;

describe('einvoice-codes legal references', () => {
  const codes = einvoiceCodesFor('IT').exemptionCodes;

  it('keeps the old reference up to 2026-12-31', () => {
    for (const code of codes) expect(legalReferenceAt(code, '2026-12-31')).toBe(code.legalReference);
  });

  it('cites no repealed act from 2027-01-01, within the 100 characters FatturaPA allows', () => {
    for (const code of codes) {
      const reference = legalReferenceAt(code, '2027-01-01');
      expect(reference).not.toMatch(REPEALED);
      expect(reference.length).toBeLessThanOrEqual(100);
    }
  });

  it('names both the gold and the silver article for N6.2 from 2027-01-01', () => {
    const gold = codes.find((code) => code.code === 'N6.2');
    expect(gold && legalReferenceAt(gold, '2027-01-01')).toBe(
      'Inversione contabile artt. 64 c. 5 e 67 c. 7 D.Lgs. 10/2026',
    );
  });
});
