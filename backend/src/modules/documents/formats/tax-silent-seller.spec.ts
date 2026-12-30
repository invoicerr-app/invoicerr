import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { resolveInvoiceCrossBorderTax } from '../tax/resolve-invoice-tax';
import { buildEuInvoiceForDocument, newEuInvoiceService } from './shared-build';
import { EN16931_UBL_SCH, validateSchematron } from './vendored/validate-schematron';

const seller = {
  name: 'Muster Beratung',
  address: 'Marktgasse 1',
  city: 'Bern',
  postalCode: '3011',
  country: 'Switzerland',
  partyIdentifiers: [{ scheme: 'LEGAL_ID', value: 'CHE-123.456.789' }],
};

const buyer = {
  name: 'Acme GmbH',
  address: 'Friedrichstrasse 42',
  city: 'Berlin',
  postalCode: '10117',
  country: 'Germany',
  partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
};

describe('a seller outside the tax: the XML says "not subject" and words nothing', () => {
  it('builds a valid category O invoice, without a rate or a VAT identifier', async () => {
    const { data } = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'CH', taxScheme: 'FRANCHISE_BASE' },
      buyer: { countryCode: 'DE' },
      data: {
        client: 'client-1',
        issueDate: '2026-10-01',
        dueDate: '2026-10-31',
        currency: 'CHF',
        lines: [
          {
            description: 'Consulting',
            quantity: 1,
            unit: 'unit',
            unitPrice: 100,
            vatRate: '8.1',
            supplyType: 'SERVICES',
          },
        ],
      },
    });

    const invoice = buildEuInvoiceForDocument(
      buildInvoiceDescriptor(),
      { id: 'doc-1', data, displayNumber: 'INV-2026-0001', status: 'sent' },
      seller,
      buyer,
    );
    const xml = (await newEuInvoiceService().generate(invoice, { format: 'UBL', lang: 'en' })) as string;

    expect(validateSchematron(xml, EN16931_UBL_SCH).errors).toEqual([]);
    expect(xml).toContain('VATEX-EU-O');
    expect(xml).not.toContain('cbc:Percent');
    // The buyer's number may still be their Peppol address; it is not declared as a VAT identifier.
    expect(xml).not.toContain('PartyTaxScheme');
  }, 30_000);
});
