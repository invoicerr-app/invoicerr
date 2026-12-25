import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { legalMentionsFor } from '../rendering/render-instance-pdf';
import { assertValidMentionRule, InvalidMentionRuleError, InvoiceNoteRule } from './schema';
import { defaultMentionsCatalog } from './registry';

const descriptor = buildInvoiceDescriptor();
const CASH_SELLER = { reportingProfile: { cashAccounting: 'USED' } };

function printed(data: Record<string, unknown> = {}, seller = {}): string[] {
  const invoice = { issueDate: '2027-01-15', lines: [{ vatRate: '23' }], ...data };
  return legalMentionsFor(descriptor, 'PL', invoice, seller).map((mention) => mention.text);
}

describe('PDF mentions declared by the seller or on the invoice', () => {
  it('prints none of them when nothing is declared', () => {
    expect(printed()).toEqual([]);
  });

  it('prints "metoda kasowa" for a seller who declares the cash method', () => {
    expect(printed({}, CASH_SELLER)).toEqual(['metoda kasowa']);
  });

  it('leaves "metoda kasowa" off an invoice made only of intra-Community supplies', () => {
    const lines = [{ vatRate: '0', __crossBorderCategory: 'K' }];

    expect(printed({ lines }, CASH_SELLER)).toEqual([]);
  });

  it('prints "mechanizm podzielonej płatności" only when the invoice declares it', () => {
    expect(printed({ splitPayment: true })).toEqual(['mechanizm podzielonej płatności']);
    expect(printed({ splitPayment: false })).toEqual([]);
  });

  it('prints each stated exemption basis once', () => {
    const exempt = { vatRate: 'pl-exempt-other', exemptionBasis: 'art. 43 ust. 1 pkt 26 ustawy o VAT' };

    expect(printed({ lines: [exempt, exempt] })).toEqual([
      'Zwolnienie od podatku, podstawa prawna: art. 43 ust. 1 pkt 26 ustawy o VAT',
    ]);
  });

  it('prints no basis without one, or for a line taxed at another rate', () => {
    expect(printed({ lines: [{ vatRate: 'pl-exempt-other' }] })).toEqual([]);
    expect(printed({ lines: [{ vatRate: '23', exemptionBasis: 'left over' }] })).toEqual([]);
  });

  it('quotes the law for every Polish mention', () => {
    const rules = defaultMentionsCatalog.fileFor('PL')!.invoiceNotes.map((entry) => entry.value);

    expect(rules).toHaveLength(3);
    for (const rule of rules as InvoiceNoteRule[]) {
      expect(rule.provenance).toMatchObject({ kind: 'legal', sourceCheckedAt: '2026-12-25' });
    }
  });

  it.each([
    ['an empty document flag', { documentFlag: ' ' }],
    ['an empty category list', { exceptWhenEveryLineCategory: [] }],
    ['a line value with no placeholder', { lineValue: { field: 'basis', vatRates: ['x'] } }],
    ['a line value with no VAT rate', { text: '{lineValue}', lineValue: { field: 'basis', vatRates: [] } }],
    ['provenance with no source', { provenance: { kind: 'legal', sourceText: '', sourceCheckedAt: '' } }],
  ])('refuses to load %s', (_name, broken) => {
    const value = { text: 'x', legalRef: 'y', statutory: true, ...broken } as InvoiceNoteRule;

    expect(() => assertValidMentionRule({ validFrom: '1900-01-01', value }, 'test')).toThrow(
      InvalidMentionRuleError,
    );
  });
});
