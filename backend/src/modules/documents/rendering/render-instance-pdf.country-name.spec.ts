import { vi, type Mock, type MockedFunction } from 'vitest';

import prisma from '@/prisma/prisma.service';

import { resolveDocumentCustomFieldDescriptors } from '../company-custom-fields/persistence';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { resolveEnabledPaymentMethodPresentations } from '../payment-methods/persistence';
import { buildClientReferenceProvider } from '../references/client-reference.provider';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { renderDocumentInstance } from './render-instance-pdf';
import { renderPdf } from './render-pdf';

vi.mock('./render-pdf');
vi.mock('../payment-methods/persistence');
vi.mock('../company-custom-fields/persistence');
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: { company: { findUnique: vi.fn() }, client: { findFirst: vi.fn() } },
}));

const mockedRenderPdf = renderPdf as MockedFunction<typeof renderPdf>;

interface Country {
  country: string;
  countryCode: string;
}

async function renderInvoice(
  seller: Country,
  buyer: Country,
  language: string,
  { exemptVat = false, lines = [] as Record<string, unknown>[] } = {},
): Promise<string> {
  (prisma.company.findUnique as Mock).mockResolvedValue({
    name: 'Seller Ltd',
    address: '1 Main Street',
    addressLine2: null,
    city: 'Capital',
    postalCode: '1000',
    state: null,
    ...seller,
    iban: null,
    language,
    documentLocale: null,
    exemptVat,
    companyLaw: null,
    brandingAccentColor: null,
    brandingFont: null,
    brandingLogoId: null,
    brandingTemplate: null,
    partyIdentifiers: [],
  });
  (prisma.client.findFirst as Mock).mockResolvedValue({
    language: null,
    address: '2 Market Square',
    addressLine2: null,
    postalCode: '2000',
    city: 'Harbour',
    state: null,
    ...buyer,
    type: 'COMPANY',
    vatRegistered: true,
    partyIdentifiers: [],
  });
  const referenceRegistry = new EntityReferenceRegistry();
  const clientsService = { getClientById: vi.fn().mockResolvedValue({ id: 'client-1', name: 'Buyer Corp' }) };
  referenceRegistry.register('client', buildClientReferenceProvider(clientsService as never));

  await renderDocumentInstance(
    { referenceRegistry },
    'company-1',
    buildInvoiceDescriptor(),
    {
      id: 'invoice-1',
      status: 'draft',
      data: { client: 'client-1', currency: 'EUR', issueDate: '2026-10-01', lines },
      createdAt: new Date('2026-10-01T00:00:00Z'),
      displayNumber: null,
      atcud: null,
      acceptedOption: null,
      buyerIdentifiers: null,
    },
    'on-demand',
  );
  return mockedRenderPdf.mock.calls[0][0];
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedRenderPdf.mockResolvedValue(Buffer.from('pdf-bytes'));
  (resolveDocumentCustomFieldDescriptors as Mock).mockResolvedValue([]);
  (resolveEnabledPaymentMethodPresentations as Mock).mockResolvedValue([]);
});

describe('renderDocumentInstance - country names', () => {
  it('prints the seller and buyer countries in the document language', async () => {
    const html = await renderInvoice(
      { country: 'Allemagne', countryCode: 'DE' },
      { country: 'Italie', countryCode: 'IT' },
      'de',
    );

    expect(html).toContain('<div>Deutschland</div>');
    expect(html).toContain('<div>Italien</div>');
    expect(html).not.toContain('Allemagne');
    expect(html).not.toContain('Italie<');
  });

  it('prints the remit-to country in the document language', async () => {
    const usa = { country: 'États-Unis', countryCode: 'US' };
    const html = await renderInvoice(usa, usa, 'en');

    expect(html).toContain('class="remit-to-address"');
    expect(html.match(/<div>United States<\/div>/g)).toHaveLength(3);
    expect(html).not.toContain('États-Unis');
  });
});

describe('renderDocumentInstance - a seller that must not refer to the tax', () => {
  const lines = [{ description: 'Consulting', quantity: 1, unitPrice: 100, vatRate: '0' }];
  const swiss = { country: 'Switzerland', countryCode: 'CH' };
  const french = { country: 'France', countryCode: 'FR' };

  it('prints no tax column and no tax wording for a Swiss seller outside the register', async () => {
    const html = await renderInvoice(swiss, swiss, 'en', { exemptVat: true, lines });

    expect(html).toContain('Consulting');
    expect(html).not.toMatch(/\bVAT\b/);
  });

  it('keeps the tax column for a seller whose country words the exemption', async () => {
    const html = await renderInvoice(french, french, 'en', { exemptVat: true, lines });

    expect(html).toContain('VAT rate');
  });
});
