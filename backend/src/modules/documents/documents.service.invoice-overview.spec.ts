/** Issue #1282 - the collections chart counts the same payments as the "Collected" tiles. */
import { vi, type Mock } from 'vitest';

import prisma from '@/prisma/prisma.service';

import { ActionExtensionRegistry } from './actions/action-extensions';
import { ActionRegistry } from './actions/action-registry';
import { ContributionRegistry } from './contributions/contribution-registry';
import { FieldKindRegistry } from './descriptors/field-kinds';
import { buildInvoiceDescriptor } from './descriptors/invoice.descriptor';
import { DocumentTypeRegistry } from './descriptors/type-registry';
import { DocumentsService } from './documents.service';
import * as persistence from './persistence';
import { EntityReferenceRegistry } from './references/reference-registry';
import * as payments from './settlement/payments';
import * as unsettledInvoices from './settlement/unsettled-invoices';
import { TransportRegistry } from './transports/transport-registry';

vi.mock('./persistence');
vi.mock('./settlement/payments');
vi.mock('./settlement/unsettled-invoices', async () => {
  const actual = await vi.importActual('./settlement/unsettled-invoices');
  return { ...actual, resolveUnsettledInvoiceBalances: vi.fn() };
});
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: { company: { findUnique: vi.fn() } },
}));

function buildService(): DocumentsService {
  const typeRegistry = new DocumentTypeRegistry();
  typeRegistry.register(buildInvoiceDescriptor());
  return new DocumentsService(
    typeRegistry,
    new FieldKindRegistry(),
    new ActionRegistry(),
    new ActionExtensionRegistry(),
    new EntityReferenceRegistry(),
    new TransportRegistry(),
    new ContributionRegistry(),
  );
}

describe('DocumentsService.invoiceOverview - collected money', () => {
  afterEach(() => vi.resetAllMocks());

  it('counts payments of sent and imported invoices, not those left on a cancelled one', async () => {
    (prisma.company.findUnique as Mock).mockResolvedValue({ currency: 'EUR' });
    (persistence.listAllDocuments as Mock).mockResolvedValue(
      ['sent', 'imported', 'cancelled'].map((status) => ({ id: status, status, data: {} })),
    );
    (unsettledInvoices.resolveUnsettledInvoiceBalances as Mock).mockResolvedValue([]);
    const paidAt = new Date();
    (payments.listPaymentsInRange as Mock).mockResolvedValue(
      [
        ['sent', 10000],
        ['imported', 2000],
        ['cancelled', 500],
      ].map(([documentId, amountMinor]) => ({ documentId, amountMinor, currency: 'EUR', paidAt })),
    );

    const overview = await buildService().invoiceOverview('company-1');

    const month = paidAt.toISOString().slice(0, 7);
    expect(overview.months.find((entry) => entry.month === month)?.collected).toBe(120);
  });
});
