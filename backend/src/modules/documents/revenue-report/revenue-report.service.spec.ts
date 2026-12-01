import { Mock, vi } from 'vitest';

vi.mock('@/prisma/prisma.service', () => {
  const client = {
    company: {
      findUnique: vi.fn().mockResolvedValue({ countryCode: null, revenueBasis: null, revenuePeriod: null }),
    },
  };
  return { default: client, prisma: client };
});
vi.mock('../persistence', () => ({ listAllDocuments: vi.fn() }));
vi.mock('../settlement/payments', () => ({ listPaymentsInRange: vi.fn() }));
vi.mock('../contributions/currency-consolidation', () => ({
  loadCurrencyContext: vi.fn().mockResolvedValue({ referenceCurrency: null, rates: [] }),
}));

const { listAllDocuments } = await import('../persistence');
const { listPaymentsInRange } = await import('../settlement/payments');
const { buildCashedRevenueReport } = await import('./revenue-report.service');

const INVOICES = [
  { id: 'inv-sent', typeId: 'invoice', status: 'sent' },
  { id: 'inv-imported', typeId: 'invoice', status: 'imported' },
  { id: 'inv-cancelled', typeId: 'invoice', status: 'cancelled' },
];

function payment(documentId: string, amountMinor: number) {
  return { documentId, currency: 'EUR', amountMinor, paidAt: new Date('2026-03-10T12:00:00.000Z') };
}

beforeEach(() => {
  (listAllDocuments as Mock).mockImplementation(
    async (_companyId: string, options: { status?: string[] }) =>
      INVOICES.filter((invoice) => !options.status || options.status.includes(invoice.status)),
  );
  (listPaymentsInRange as Mock).mockResolvedValue([
    payment('inv-sent', 10000),
    payment('inv-imported', 2500),
    payment('inv-cancelled', 700),
  ]);
});

describe('buildCashedRevenueReport', () => {
  it('counts payments on sent and imported invoices, never on a cancelled one', async () => {
    const report = await buildCashedRevenueReport('company-1', {
      granularity: 'monthly',
      from: '2026-03-01',
      to: '2026-03-31',
    });

    expect(report.periods).toHaveLength(1);
    expect(report.periods[0].byCurrency).toEqual([
      expect.objectContaining({ currency: 'EUR', totalMinor: 12500 }),
    ]);
  });
});
