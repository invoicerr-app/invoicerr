import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { ciiFormatProvider } from './cii-provider';
import { DocumentFormatParty } from './format-provider';
import { ublFormatProvider } from './ubl-provider';

const descriptor = buildInvoiceDescriptor();

const SELLER: DocumentFormatParty = {
  name: 'Dupont Consulting SARL',
  address: '12 Rue de la Paix',
  city: 'Paris',
  postalCode: '75002',
  country: 'France',
  email: 'contact@dupont-consulting.example',
  phone: '+33102030405',
  partyIdentifiers: [
    { scheme: 'VAT', value: 'FR12345678901' },
    { scheme: 'LEGAL_ID', value: '12345678900017' },
  ],
};

const BUYER: DocumentFormatParty = {
  name: 'Acme GmbH',
  address: 'Friedrichstrasse 42',
  city: 'Berlin',
  postalCode: '10117',
  country: 'Germany',
  partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
};

function invoiceWithLineDates(...dates: (string | undefined)[]) {
  return {
    id: 'doc-1',
    displayNumber: 'INV-2026-0001',
    status: 'sent',
    data: {
      client: 'client-1',
      issueDate: '2026-12-22',
      dueDate: '2027-01-22',
      currency: 'EUR',
      lines: dates.map((date) => ({
        description: 'Work',
        quantity: 1,
        unit: 'hour',
        unitPrice: 100,
        vatRate: '20',
        date,
      })),
    },
  };
}

async function build(provider: typeof ciiFormatProvider, ...dates: (string | undefined)[]) {
  const result = await provider.build(descriptor, invoiceWithLineDates(...dates), SELLER, BUYER);
  expect(result.validation.errors).toEqual([]);
  return Buffer.from(result.bytes).toString('utf-8').replace(/>\s+</g, '><');
}

const ciiDate = (tag: string, date: string) =>
  new RegExp(`${tag}><udt:DateTimeString format="102">${date}<`);

describe('delivery date of an e-invoice follows the line dates', () => {
  describe('CII', () => {
    it('keeps the issue date when no line is dated', async () => {
      const xml = await build(ciiFormatProvider, undefined);
      expect(xml).toMatch(ciiDate('OccurrenceDateTime', '20261222'));
      expect(xml).not.toContain('BillingSpecifiedPeriod');
    }, 30_000);

    it('states the date all lines share', async () => {
      const xml = await build(ciiFormatProvider, '2026-11-30', '2026-11-30');
      expect(xml).toMatch(ciiDate('OccurrenceDateTime', '20261130'));
      expect(xml).not.toContain('BillingSpecifiedPeriod');
    }, 30_000);

    it('states a billing period and per-line periods when dates differ, undated lines counting as the issue date', async () => {
      const xml = await build(ciiFormatProvider, '2026-11-15', undefined);
      expect(xml).not.toContain('ActualDeliverySupplyChainEvent');
      expect(xml).toContain('ApplicableHeaderTradeDelivery');
      expect(xml.match(/<ram:BillingSpecifiedPeriod>/g)).toHaveLength(3);
      expect(xml).toMatch(ciiDate('StartDateTime', '20261115'));
      expect(xml).toMatch(ciiDate('EndDateTime', '20261222'));
    }, 30_000);
  });

  describe('UBL', () => {
    it('states the date all lines share', async () => {
      const xml = await build(ublFormatProvider, '2026-11-30');
      expect(xml).toContain('<cbc:ActualDeliveryDate>2026-11-30</cbc:ActualDeliveryDate>');
      expect(xml).not.toContain('InvoicePeriod');
    }, 30_000);

    it('states a billing period and per-line periods when dates differ', async () => {
      const xml = await build(ublFormatProvider, '2026-11-15', '2026-11-30');
      expect(xml).not.toContain('ActualDeliveryDate');
      expect(xml.match(/<cac:InvoicePeriod>/g)).toHaveLength(3);
      expect(xml).toContain('<cbc:StartDate>2026-11-15</cbc:StartDate><cbc:EndDate>2026-11-30</cbc:EndDate>');
    }, 30_000);
  });
});
