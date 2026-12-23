import { vi, type Mock, type MockedFunction } from 'vitest';

import prisma from '@/prisma/prisma.service';

import { resolveDocumentCustomFieldDescriptors } from '../company-custom-fields/persistence';
import { buildCreditNoteDescriptor } from '../descriptors/credit-note.descriptor';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { buildQuoteDescriptor } from '../descriptors/quote.descriptor';
import { buildReceivedInvoiceDescriptor } from '../descriptors/received-invoice.descriptor';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { resolveEnabledPaymentMethodPresentations } from '../payment-methods/persistence';
import { findOwnedDocument } from '../persistence';
import { buildClientReferenceProvider } from '../references/client-reference.provider';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { ROW_ID_KEY } from '../row-selection/row-selection';
import { renderDocumentInstance } from './render-instance-pdf';
import { renderPdf } from './render-pdf';

vi.mock('./render-pdf');
vi.mock('../persistence');
vi.mock('../payment-methods/persistence');
vi.mock('../company-custom-fields/persistence');
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: { company: { findUnique: vi.fn() }, client: { findFirst: vi.fn() } },
}));

const mockedRenderPdf = renderPdf as MockedFunction<typeof renderPdf>;

const LINES = [{ description: 'Consulting', quantity: 1, unitPrice: 100, vatRate: 6.25 }];

/** Wording that belongs to EU VAT invoices and must never reach a US seller's page. */
const EU_WORDING = [
  /\bVAT\b/,
  /\bTVA\b/,
  /reverse charge/i,
  /autoliquidation/i,
  /intra-?community/i,
  /intracommunautaire/i,
  /\bIBAN\b/,
  /\bSEPA\b/,
  /\bSIRE[NT]\b/,
  /\bOSS\b/,
  /2006\/112/,
  /L441/,
];

/** The text a reader sees: the stylesheet and the markup removed. */
function visibleText(html: string): string {
  return html
    .replaceAll(/<style[\s\S]*?<\/style>/g, ' ')
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll('&#039;', "'")
    .replaceAll(/\s+/g, ' ');
}

async function renderUsDocument(descriptor: DocumentTypeDescriptor, data: Record<string, unknown>) {
  (prisma.company.findUnique as Mock).mockResolvedValue({
    name: 'Lone Star Consulting LLC',
    address: '100 Congress Ave',
    addressLine2: null,
    city: 'Austin',
    postalCode: '78701',
    state: 'TX',
    country: 'United States',
    countryCode: 'US',
    iban: null,
    language: null,
    documentLocale: null,
    exemptVat: false,
    companyLaw: null,
    brandingAccentColor: null,
    brandingFont: null,
    brandingLogoId: null,
    brandingTemplate: null,
    partyIdentifiers: [{ scheme: 'LEGAL_ID', value: '12-3456789' }],
  });
  (prisma.client.findFirst as Mock).mockResolvedValue({
    language: null,
    address: '1 Main St',
    addressLine2: null,
    postalCode: '73301',
    city: 'Dallas',
    state: 'TX',
    country: 'United States',
    countryCode: 'US',
    type: 'COMPANY',
    vatRegistered: false,
    partyIdentifiers: [],
  });
  const referenceRegistry = new EntityReferenceRegistry();
  const clientsService = { getClientById: vi.fn().mockResolvedValue({ id: 'client-1', name: 'Buyer Corp' }) };
  referenceRegistry.register('client', buildClientReferenceProvider(clientsService as never));
  referenceRegistry.register('supplier', buildClientReferenceProvider(clientsService as never));

  await renderDocumentInstance(
    { referenceRegistry },
    'company-1',
    descriptor,
    {
      id: 'doc-1',
      status: 'sent',
      data: { client: 'client-1', currency: 'USD', lines: LINES, ...data },
      createdAt: new Date('2027-01-04T00:00:00Z'),
      displayNumber: 'INVOICE-2027-0001',
      atcud: null,
      acceptedOption: null,
      buyerIdentifiers: null,
    },
    'on-demand',
  );

  const html = mockedRenderPdf.mock.calls[0][0];
  return { html, text: visibleText(html) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedRenderPdf.mockResolvedValue(Buffer.from('pdf-bytes'));
  (resolveDocumentCustomFieldDescriptors as Mock).mockResolvedValue([]);
  (resolveEnabledPaymentMethodPresentations as Mock).mockResolvedValue([]);
});

describe('a US seller prints only US-relevant mentions', () => {
  describe('invoice', () => {
    const render = () =>
      renderUsDocument(buildInvoiceDescriptor(), { issueDate: '2027-01-04', dueDate: '2027-02-03' });

    it('prints the EIN, the sales tax line and the payment terms', async () => {
      const { text } = await render();

      expect(text).toContain('EIN: 12-3456789');
      expect(text).toContain('Sales tax (TX) 6.25% on');
      expect(text).toContain('Payment terms: Net 30');
    });

    it('prints a remit-to block naming the seller and its address', async () => {
      const { text } = await render();

      expect(text).toContain(
        'Remit to Lone Star Consulting LLC 100 Congress Ave Austin, TX 78701 United States',
      );
    });

    it('prints no legal-mention block, since no US mention is mandated', async () => {
      const { html } = await render();

      expect(html).not.toContain('class="legal-mentions"');
    });

    it('prints no EU VAT wording', async () => {
      const { text } = await render();

      for (const pattern of EU_WORDING) expect(text).not.toMatch(pattern);
    });
  });

  describe('quote', () => {
    const render = () => renderUsDocument(buildQuoteDescriptor(), { issueDate: '2027-01-04' });

    it('names the tax "Sales tax" and prints the EIN, with no payment terms or remit-to block', async () => {
      const { text } = await render();

      expect(text).toContain('Sales tax');
      expect(text).toContain('EIN: 12-3456789');
      expect(text).not.toContain('Payment terms');
      expect(text).not.toContain('Remit to');
    });

    it('prints no EU VAT wording', async () => {
      const { text } = await render();

      for (const pattern of EU_WORDING) expect(text).not.toMatch(pattern);
    });
  });

  describe('credit memo', () => {
    const render = () =>
      renderUsDocument(buildCreditNoteDescriptor(), { issueDate: '2027-01-04', reason: 'Refund' });

    it('names the tax "Sales tax" and asks for no payment', async () => {
      const { text } = await render();

      expect(text).toContain('Sales tax');
      expect(text).not.toContain('Payment terms');
      expect(text).not.toContain('Remit to');
    });

    it('prints no EU VAT wording', async () => {
      const { text } = await render();

      for (const pattern of EU_WORDING) expect(text).not.toMatch(pattern);
    });
  });
});

describe('a US sale: buyer state and linked credit memo', () => {
  it('names the buyer state on the sales tax line of a domestic sale', async () => {
    const { text } = await renderUsDocument(buildInvoiceDescriptor(), { issueDate: '2027-01-04' });

    expect(text).toContain('Sales tax (TX) 6.25% on');
  });

  it("never takes the tax state from a supplier's address", async () => {
    const { text } = await renderUsDocument(buildReceivedInvoiceDescriptor(), {
      client: undefined,
      supplierClient: 'client-1',
      issueDate: '2027-01-04',
    });

    expect(text).toContain('1 Main St');
    expect(text).toContain('Sales tax 6.25% on');
    expect(text).not.toContain('Sales tax (TX)');
  });

  it("prints the invoice's client and exemption certificate on a linked credit memo", async () => {
    (findOwnedDocument as Mock).mockResolvedValue({
      id: 'inv-1',
      displayNumber: 'INVOICE-2027-0001',
      data: {
        client: 'client-1',
        issueDate: '2027-01-04',
        currency: 'USD',
        lines: [{ [ROW_ID_KEY]: 'line-1', ...LINES[0] }],
        __crossBorderMentions: [{ code: 'EXEMPT', text: 'Exemption certificate TX-123' }],
      },
    });

    const { text } = await renderUsDocument(buildCreditNoteDescriptor(), {
      client: undefined,
      lines: [],
      invoice: 'inv-1',
      correctedLines: ['line-1'],
      issueDate: '2027-01-05',
      reason: 'Refund',
    });

    expect(text).toContain('Buyer Corp');
    expect(text).toContain('1 Main St');
    expect(text).toContain('Exemption certificate TX-123');
  });
});

describe('a VAT seller', () => {
  it('prints no remit-to block', async () => {
    (prisma.company.findUnique as Mock).mockResolvedValue({
      name: 'Vendeur SAS',
      address: '1 rue de la Paix',
      addressLine2: null,
      city: 'Paris',
      postalCode: '75002',
      state: null,
      country: 'France',
      countryCode: 'FR',
      iban: null,
      language: null,
      documentLocale: null,
      exemptVat: false,
      companyLaw: null,
      brandingAccentColor: null,
      brandingFont: null,
      brandingLogoId: null,
      brandingTemplate: null,
      partyIdentifiers: [],
    });
    (prisma.client.findFirst as Mock).mockResolvedValue(null);

    await renderDocumentInstance(
      { referenceRegistry: new EntityReferenceRegistry() },
      'company-1',
      buildInvoiceDescriptor(),
      {
        id: 'doc-1',
        status: 'draft',
        data: { currency: 'EUR', issueDate: '2027-01-04', lines: [] },
        createdAt: new Date('2027-01-04T00:00:00Z'),
        displayNumber: null,
        atcud: null,
        acceptedOption: null,
        buyerIdentifiers: null,
      },
      'on-demand',
    );

    expect(mockedRenderPdf.mock.calls[0][0]).not.toContain('class="remit-to-section"');
  });
});
