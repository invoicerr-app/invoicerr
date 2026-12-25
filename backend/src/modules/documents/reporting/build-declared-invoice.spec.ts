import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { DocumentFormatParty } from '../formats/format-provider';
import { buildDeclaredInvoice } from './build-declared-invoice';

function party(overrides: Partial<DocumentFormatParty>): DocumentFormatParty {
  return { name: 'Acme', country: '', partyIdentifiers: [], ...overrides };
}

function declare(seller: DocumentFormatParty, buyer: DocumentFormatParty) {
  return buildDeclaredInvoice(
    'invoice',
    buildInvoiceDescriptor(),
    { id: 'doc-1', displayNumber: 'FT A/1', data: { issueDate: '2026-01-15', currency: 'EUR' } },
    seller,
    buyer,
  );
}

describe('buildDeclaredInvoice party country', () => {
  it('keeps the stored country code when the free-text country cannot be guessed', () => {
    const declared = declare(
      party({ country: 'Somewhere unknown', countryCode: 'PT' }),
      party({ country: 'Elsewhere unknown', countryCode: 'ES' }),
    );

    expect(declared.seller.countryCode).toBe('PT');
    expect(declared.buyer.countryCode).toBe('ES');
  });

  it('prefers the stored country code over a free-text country that disagrees', () => {
    const declared = declare(party({ country: 'France', countryCode: 'PT' }), party({ country: 'France' }));

    expect(declared.seller.countryCode).toBe('PT');
    expect(declared.buyer.countryCode).toBe('FR');
  });
});
