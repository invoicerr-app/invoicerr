import { vi, type Mock } from 'vitest';

import * as currencyRatesStore from '../../company/currency-rates/currency-rates.store';
import * as persistence from '../persistence';
import { filterLikeListAllDocuments } from '../__tests__/fake-document-instance-table';
import { DocumentInstanceResult } from '../actions/action-registry';
import { formatServerMessages } from '../messages/server-message';
import { ContributionRegistry } from './contribution-registry';
import { registerReceivedInvoiceContributions } from './received-invoice-contributions';
import { MetricWidget } from './widgets';

// Same "mock only the DB-touching reads, keep the real pure helpers" discipline as
// expense-contributions.currency.spec.ts.
vi.mock('../persistence', async () => {
  const actual = await vi.importActual<typeof import('../persistence')>('../persistence');
  return { ...actual, listAllDocuments: vi.fn() };
});
vi.mock('../../company/currency-rates/currency-rates.store', async () => {
  const actual = await vi.importActual('../../company/currency-rates/currency-rates.store');
  return { ...actual, getReferenceCurrency: vi.fn(), listCurrencyRates: vi.fn() };
});

const listAllDocuments = persistence.listAllDocuments as Mock;
const getReferenceCurrency = currencyRatesStore.getReferenceCurrency as Mock;
const listCurrencyRates = currencyRatesStore.listCurrencyRates as Mock;

function seedDocuments(rows: DocumentInstanceResult[]): void {
  listAllDocuments.mockImplementation(async (_companyId: string, options = {}) =>
    filterLikeListAllDocuments(rows, options),
  );
}

function receivedInvoice(id: string, data: Record<string, unknown>): DocumentInstanceResult {
  return {
    id,
    typeId: 'received-invoice',
    status: 'received',
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    data,
  };
}

/** The handler a real dashboard request runs: the one registered for the dashboard location. */
function registeredDashboardHandler() {
  const registry = new ContributionRegistry();
  registerReceivedInvoiceContributions(registry);
  const handler = registry.resolve('received-invoice', 'dashboard');
  if (!handler) throw new Error('received-invoice dashboard handler not registered');
  return handler;
}

const pendingLink = { typeId: 'received-invoice', status: ['received'] };

describe('received-invoice dashboard consolidation', () => {
  beforeEach(() => {
    listAllDocuments.mockReset();
    getReferenceCurrency.mockReset();
    listCurrencyRates.mockReset();
  });

  it('no referenceCurrency set: the base widgets, untouched', async () => {
    seedDocuments([receivedInvoice('ri-1', { grossAmount: 100, currency: 'EUR' })]);
    getReferenceCurrency.mockResolvedValue(null);
    listCurrencyRates.mockResolvedValue([]);

    const widgets = await registeredDashboardHandler()({ companyId: 'c1' });

    expect(widgets).toEqual([
      {
        id: 'received-invoice:pending-count',
        kind: 'metric',
        label: 'Received invoices pending review',
        value: 1,
        link: pendingLink,
      },
      {
        id: 'received-invoice:pending-amount:EUR',
        kind: 'metric',
        label: 'Received invoices pending (EUR)',
        unit: 'EUR',
        value: 100,
        link: pendingLink,
      },
    ]);
  });

  it('no amount recorded: only the count, and the currency context is never read', async () => {
    seedDocuments([receivedInvoice('ri-1', {})]);
    getReferenceCurrency.mockResolvedValue('EUR');
    listCurrencyRates.mockResolvedValue([]);

    const widgets = await registeredDashboardHandler()({ companyId: 'c1' });

    expect(widgets.map((widget) => widget.id)).toEqual(['received-invoice:pending-count']);
    expect(getReferenceCurrency).not.toHaveBeenCalled();
  });

  it('every currency resolves: adds ONE consolidated metric with the rate used', async () => {
    seedDocuments([
      receivedInvoice('ri-eur', { grossAmount: 100, currency: 'EUR' }),
      receivedInvoice('ri-usd', { grossAmount: 50, currency: 'USD' }),
    ]);
    getReferenceCurrency.mockResolvedValue('EUR');
    listCurrencyRates.mockResolvedValue([
      {
        id: 'r1',
        companyId: 'c1',
        from: 'USD',
        to: 'EUR',
        rate: 0.92,
        asOf: new Date('2026-08-15'),
        source: 'manual',
        createdAt: new Date('2026-08-15'),
      },
    ]);

    const widgets = (await registeredDashboardHandler()({ companyId: 'c1' })) as MetricWidget[];

    // 100 EUR untouched + 50 USD * 0.92 = 46 EUR converted -> 146 EUR consolidated.
    const consolidated = widgets.find((w) => w.id === 'received-invoice:pending-amount:consolidated');
    expect(consolidated).toMatchObject({
      kind: 'metric',
      label: 'Received invoices pending (consolidated, converted)',
      unit: 'EUR (converted)',
      approx: true,
      value: 146,
      link: pendingLink,
    });
    expect(formatServerMessages(consolidated?.warnings ?? [])).toEqual([
      'USD→EUR @ 0.92 (manual, 2026-08-15)',
    ]);
    expect(widgets[widgets.length - 1]).toBe(consolidated);
  });

  it('a currency with no rate: no consolidated metric, the gap named on every amount metric', async () => {
    seedDocuments([
      receivedInvoice('ri-eur', { grossAmount: 100, currency: 'EUR' }),
      receivedInvoice('ri-jpy', { grossAmount: 1000, currency: 'JPY' }),
    ]);
    getReferenceCurrency.mockResolvedValue('EUR');
    listCurrencyRates.mockResolvedValue([]);

    const widgets = (await registeredDashboardHandler()({ companyId: 'c1' })) as MetricWidget[];

    expect(widgets.find((w) => w.id === 'received-invoice:pending-amount:consolidated')).toBeUndefined();
    for (const id of ['received-invoice:pending-amount:EUR', 'received-invoice:pending-amount:JPY']) {
      expect(formatServerMessages(widgets.find((w) => w.id === id)?.warnings ?? [])).toEqual([
        'No JPY→EUR rate is set, so the consolidated total is omitted.',
      ]);
    }
    expect(widgets.find((w) => w.id === 'received-invoice:pending-count')?.warnings).toBeUndefined();
  });
});
