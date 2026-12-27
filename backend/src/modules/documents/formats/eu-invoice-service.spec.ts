import { InvoiceService } from '@e-invoice-eu/core';
import { Ajv2019 } from 'ajv/dist/2019';

import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { DocumentFormatParty } from './format-provider';
import { buildEuInvoiceForDocument, newEuInvoiceService } from './shared-build';

const SELLER: DocumentFormatParty = {
  name: 'Dupont Consulting SARL',
  address: '12 Rue de la Paix',
  city: 'Paris',
  postalCode: '75002',
  country: 'France',
  email: 'contact@dupont-consulting.example',
  partyIdentifiers: [
    { scheme: 'VAT', value: 'FR12345678901' },
    { scheme: 'LEGAL_ID', value: '12345678900017' },
  ],
};

const BUYER: DocumentFormatParty = {
  name: 'Acme GmbH',
  address: 'Friedrichstraße 42',
  city: 'Berlin',
  postalCode: '10117',
  country: 'Germany',
  partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
};

function invoice(number: string) {
  return buildEuInvoiceForDocument(
    buildInvoiceDescriptor(),
    {
      data: {
        client: 'client-1',
        issueDate: '2026-08-30',
        dueDate: '2026-09-30',
        currency: 'EUR',
        lines: [{ description: 'Consulting', quantity: 10, unit: 'hour', unitPrice: 1200, vatRate: '20' }],
      },
      displayNumber: number,
      status: 'sent',
    },
    SELLER,
    BUYER,
  );
}

describe('newEuInvoiceService', () => {
  it('compiles the invoice schema once per format, not once per document', async () => {
    const compile = vi.spyOn(Ajv2019.prototype, 'compile');

    for (const number of ['INV-1', 'INV-2', 'INV-3']) {
      await newEuInvoiceService().generate(invoice(number), { format: 'CII', lang: 'en' });
    }

    expect(compile).toHaveBeenCalledTimes(1);
    compile.mockRestore();
  });

  it.each(['CII', 'UBL'])('writes the same %s as the library', async (format) => {
    const expected = await new InvoiceService(console).generate(invoice('INV-4'), { format, lang: 'en' });

    const actual = await newEuInvoiceService().generate(invoice('INV-4'), { format, lang: 'en' });

    expect(actual).toBe(expected);
  });

  it('still refuses an invalid invoice after a valid one', async () => {
    const service = newEuInvoiceService();
    await service.generate(invoice('INV-5'), { format: 'CII', lang: 'en' });
    const broken = invoice('INV-6');
    broken['ubl:Invoice']['cbc:IssueDate'] = 'not-a-date';

    await expect(service.generate(broken, { format: 'CII', lang: 'en' })).rejects.toThrow();
  });
});
