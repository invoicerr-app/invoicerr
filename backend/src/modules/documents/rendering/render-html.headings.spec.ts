import { buildCreditNoteDescriptor } from '../descriptors/credit-note.descriptor';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { buildPurchaseOrderDescriptor } from '../descriptors/purchase-order.descriptor';
import { buildQuoteDescriptor } from '../descriptors/quote.descriptor';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { HEADING_LABELS, pdfChromeStrings } from './language/pdf-chrome-strings';
import { RenderLanguage } from './language/supported-languages';
import { renderDocumentHtml } from './render-html';

const shipped = [
  buildInvoiceDescriptor(),
  buildQuoteDescriptor(),
  buildCreditNoteDescriptor(),
  buildPurchaseOrderDescriptor(),
];
const translated: RenderLanguage[] = ['fr', 'it', 'pl', 'de', 'pt'];

function render(descriptor: DocumentTypeDescriptor, language?: RenderLanguage): string {
  return renderDocumentHtml({
    descriptor,
    instance: {
      id: 'doc-1',
      status: 'draft',
      data: { date: '2027-01-04', currency: 'EUR', notes: 'x', lines: [{ description: 'Consulting' }] },
      createdAt: new Date('2027-01-04'),
    },
    company: { name: 'Seller', address: '1 rue', city: 'Paris', postalCode: '75001' },
    referenceLabels: {},
    language,
  });
}

describe('renderDocumentHtml: headings in the document language', () => {
  it('has a wording for every title, field label and status of the shipped types', () => {
    for (const descriptor of shipped) {
      const labels = [descriptor.label, ...descriptor.fields.map((field) => field.label)];
      for (const label of labels) {
        expect(HEADING_LABELS).toContain(label);
      }
      for (const language of translated) {
        for (const status of descriptor.statuses ?? []) {
          expect(pdfChromeStrings(language).statusLabels[status.id]).toBeTruthy();
        }
      }
    }
  });

  it('prints the title, headings and status of an invoice in French', () => {
    const html = render(buildInvoiceDescriptor(), 'fr');

    expect(html).toContain('<div class="document-title">Facture</div>');
    expect(html).toContain('>Devise</div>');
    expect(html).toContain('>Lignes</div>');
    expect(html).toContain('<strong>Statut:</strong> brouillon</div>');
  });

  it('keeps the English wording and the status id in English', () => {
    const html = render(buildInvoiceDescriptor());

    expect(html).toContain('<div class="document-title">Invoice</div>');
    expect(html).toContain('<strong>Status:</strong> draft</div>');
  });

  it("leaves a plugin type's labels as declared", () => {
    const html = render({ ...buildInvoiceDescriptor(), id: 'plugin-type' }, 'de');

    expect(html).toContain('<div class="document-title">Invoice</div>');
    expect(html).toContain('>Currency</div>');
  });
});
