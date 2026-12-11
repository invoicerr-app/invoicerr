import { TaxSystemRegistry } from '../tax/tax-systems/registry';
import { paymentTermDays, sellerTaxKind } from './tax-wording';

describe('sellerTaxKind', () => {
  const registry = new TaxSystemRegistry([
    {
      countryCode: 'XS',
      kind: 'SALES_TAX',
      provenance: { kind: 'unverified', resolutionNote: 'Synthetic sales-tax country for this test.' },
    },
    {
      countryCode: 'XV',
      kind: 'VAT',
      standardRate: 20,
      provenance: { kind: 'unverified', resolutionNote: 'Synthetic VAT country for this test.' },
    },
  ]);

  it("reads the seller country's tax kind from its tax-system fact", () => {
    expect(sellerTaxKind('XS', registry)).toBe('SALES_TAX');
    expect(sellerTaxKind('xv', registry)).toBe('VAT');
  });

  it('is undefined for a missing or uncatalogued country, so the page keeps its VAT wording', () => {
    expect(sellerTaxKind(undefined, registry)).toBeUndefined();
    expect(sellerTaxKind('', registry)).toBeUndefined();
    expect(sellerTaxKind('ZZ', registry)).toBeUndefined();
  });

  it('every shipped VAT country keeps its VAT wording through the default registry', () => {
    expect(sellerTaxKind('FR')).toBe('VAT');
    expect(sellerTaxKind('DE')).toBe('VAT');
  });
});

describe('paymentTermDays', () => {
  it('counts calendar days from the issue date to the due date', () => {
    expect(paymentTermDays({ issueDate: '2027-01-01', dueDate: '2027-01-31' })).toBe(30);
    expect(paymentTermDays({ issueDate: '2027-02-01', dueDate: '2027-03-03' })).toBe(30);
    expect(paymentTermDays({ issueDate: '2027-01-15', dueDate: '2027-01-15' })).toBe(0);
  });

  it('reads the calendar date as written, whatever the time or offset after it', () => {
    expect(paymentTermDays({ issueDate: '2027-01-01T23:30:00-08:00', dueDate: '2027-01-16' })).toBe(15);
  });

  it('prints no term when a date is missing, unparseable, or the due date comes first', () => {
    expect(paymentTermDays({ issueDate: '2027-01-01' })).toBeUndefined();
    expect(paymentTermDays({ dueDate: '2027-01-01' })).toBeUndefined();
    expect(paymentTermDays({ issueDate: 'soon', dueDate: '2027-01-01' })).toBeUndefined();
    expect(paymentTermDays({ issueDate: 20270101, dueDate: '2027-01-01' })).toBeUndefined();
    expect(paymentTermDays({ issueDate: '2027-01-31', dueDate: '2027-01-01' })).toBeUndefined();
  });
});
