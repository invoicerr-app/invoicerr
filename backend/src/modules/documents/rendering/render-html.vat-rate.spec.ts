import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { renderDocumentHtml } from './render-html';

function render(vatRate: string): string {
  return renderDocumentHtml({
    descriptor: buildInvoiceDescriptor(),
    instance: {
      id: 'doc-1',
      status: 'sent',
      data: { lines: [{ description: 'Consulting', quantity: 1, unitPrice: 100, vatRate }] },
      createdAt: new Date('2027-01-04'),
    },
    company: { name: 'Seller GmbH', address: '1 Markt', city: 'Berlin', postalCode: '10115' },
    referenceLabels: {},
  });
}

describe('renderDocumentHtml: VAT rate line column', () => {
  it.each([
    ['de-standard', '19%'],
    ['fr-standard', '20%'],
  ])('prints the percentage of the catalog rate %s', (id, percentage) => {
    const html = render(id);

    expect(html).toContain(`<td>${percentage}</td>`);
    expect(html).not.toContain(id);
  });

  it('keeps a value that is not a catalog id as stored', () => {
    expect(render('20')).toContain('<td>20</td>');
  });
});
