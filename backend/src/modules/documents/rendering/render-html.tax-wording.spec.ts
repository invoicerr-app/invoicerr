import { documentLineFields } from '../descriptors/document-lines';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { DocumentTotals } from '../totals/compute-totals';
import { renderDocumentHtml, RenderDocumentHtmlInput } from './render-html';

const lineFields = documentLineFields({ required: true, vatRateRequired: true });

const descriptor: DocumentTypeDescriptor = {
  id: 'invoice',
  label: 'Invoice',
  fields: [{ key: 'lines', kind: 'array', label: 'Lines', fields: lineFields }],
  actions: [],
};

const totals: DocumentTotals = {
  currency: 'USD',
  lines: [],
  netMinor: 10000,
  vatMinor: 825,
  grossMinor: 10825,
  vatBreakdown: [{ ratePercent: 8.25, baseMinor: 10000, vatMinor: 825 }],
  warnings: [],
  showVat: true,
};

function render(overrides: Partial<RenderDocumentHtmlInput> = {}): string {
  return renderDocumentHtml({
    descriptor,
    instance: {
      id: 'doc-1',
      status: 'sent',
      data: { lines: [{ description: 'Consulting', quantity: 1, unitPrice: 100, vatRate: 8.25 }] },
      createdAt: new Date('2027-01-04'),
    },
    company: { name: 'Seller Inc.', address: '1 Market St', city: 'Austin', postalCode: '78701' },
    referenceLabels: {},
    totals,
    ...overrides,
  });
}

describe('renderDocumentHtml: tax wording', () => {
  it('names the tax "Sales tax" in the totals and the line header for a sales-tax seller', () => {
    const html = render({ taxKind: 'SALES_TAX' });

    expect(html).toContain('Sales tax 8.25% on 100.00 USD');
    expect(html).toContain('>Sales tax rate<');
    expect(html).not.toContain('VAT');
  });

  it('keeps the VAT wording for a VAT seller and when no kind is known', () => {
    for (const html of [render({ taxKind: 'VAT' }), render()]) {
      expect(html).toContain('VAT 8.25% on 100.00 USD');
      expect(html).toContain('>VAT rate<');
      expect(html).not.toContain('Sales tax');
    }
  });

  it('translates the sales-tax wording with the recipient language', () => {
    const html = render({ taxKind: 'SALES_TAX', language: 'fr' });

    expect(html).toContain('Taxe de vente 8.25% sur 100.00 USD');
    expect(html).not.toContain('TVA');
  });

  it('a VAT render is byte-for-byte the same as one that never named a tax kind', () => {
    expect(render({ taxKind: 'VAT' })).toBe(render());
  });
});

describe('renderDocumentHtml: payment terms', () => {
  it('prints "Net N" for a term of N days', () => {
    expect(render({ paymentTermDays: 30 })).toContain('<strong>Payment terms:</strong> Net 30</div>');
  });

  it('prints "Due on receipt" for a zero-day term', () => {
    expect(render({ paymentTermDays: 0 })).toContain('<strong>Payment terms:</strong> Due on receipt</div>');
  });

  it('translates the line with the recipient language', () => {
    expect(render({ paymentTermDays: 45, language: 'fr' })).toContain(
      '<strong>Conditions de paiement:</strong> Net 45 jours</div>',
    );
  });

  it('prints no payment-term line when none is given', () => {
    expect(render()).not.toContain('payment-terms');
    expect(render()).not.toContain('Payment terms');
  });
});
