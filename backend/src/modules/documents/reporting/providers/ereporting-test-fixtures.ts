/**
 * Shared B2C invoice fixture for the e-reporting specs (unit contract and live round-trips), so each
 * spec states only what differs from a plain French B2C sale instead of repeating the whole document.
 */
import { DeclaredInvoice, DeclaredParty } from '../declaration-provider';

export interface TestInvoiceOptions {
  documentId: string;
  number: string;
  issueDate: string;
  seller?: Partial<DeclaredParty>;
  buyer?: Partial<DeclaredParty>;
  description?: string;
}

function frenchParty(name: string, address: string, overrides: Partial<DeclaredParty> = {}): DeclaredParty {
  return {
    name,
    countryCode: 'FR',
    vatNumber: undefined,
    legalId: undefined,
    address,
    city: 'Paris',
    postalCode: '75002',
    ...overrides,
  };
}

/** A one-line, 100 EUR net service sold to a private French buyer at 20 % VAT. */
export function buildTestDeclaredInvoice(options: TestInvoiceOptions): DeclaredInvoice {
  return {
    documentId: options.documentId,
    typeId: 'invoice',
    number: options.number,
    issueDate: options.issueDate,
    currency: 'EUR',
    seller: frenchParty('Invoicerr Live Seller', '1 rue de la Paix', options.seller),
    buyer: frenchParty('Private Buyer', '2 rue de la Paix', options.buyer),
    lines: [
      {
        description: options.description ?? 'Live service',
        quantity: 1,
        unitPrice: 100,
        vatRatePercent: 20,
        netAmount: 100,
        vatAmount: 20,
        grossAmount: 120,
      },
    ],
    lineNatures: ['service'],
    netTotal: 100,
    vatTotal: 20,
    grossTotal: 120,
  };
}
