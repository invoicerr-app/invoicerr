import { vi } from 'vitest';

import { DocumentInstanceResult } from '../actions/action-registry';
import { buildReceivedInvoiceDescriptor } from '../descriptors/received-invoice.descriptor';
import { loadDocumentSettlement } from './load-settlement';
import { listPayments } from './payments';

vi.mock('./payments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./payments')>()),
  listPayments: vi.fn(async () => []),
}));

const descriptor = buildReceivedInvoiceDescriptor();

function received(data: Record<string, unknown>): DocumentInstanceResult {
  return {
    id: 'ri-1',
    typeId: 'received-invoice',
    status: 'approved',
    data,
    createdAt: new Date('2026-08-01'),
    updatedAt: new Date('2026-08-01'),
  };
}

function paid(amountMinor: number) {
  vi.mocked(listPayments).mockResolvedValueOnce([{ amountMinor, documentAmountMinor: amountMinor }] as never);
}

const settle = (data: Record<string, unknown>) =>
  loadDocumentSettlement('company-1', descriptor, received(data)).then((view) => view.settlement);

describe('loadDocumentSettlement: a received invoice', () => {
  it('owes its stated gross when it has no line', async () => {
    expect(await settle({ currency: 'EUR', grossAmount: 449.81 })).toMatchObject({
      totalGrossMinor: 44981,
      outstandingMinor: 44981,
      settled: false,
    });
  });

  it('owes its stated gross even when the lines add up to less', async () => {
    paid(10000);
    const lines = [{ description: 'Services', quantity: 1, unitPrice: 100 }];
    expect(await settle({ currency: 'EUR', grossAmount: 120, lines })).toMatchObject({
      outstandingMinor: 2000,
      settled: false,
    });
  });

  it('is settled once payments reach the stated gross', async () => {
    paid(44981);
    expect(await settle({ currency: 'EUR', grossAmount: 449.81 })).toMatchObject({ settled: true });
  });

  it('falls back to its lines when no gross is stated', async () => {
    const lines = [{ description: 'Services', quantity: 2, unitPrice: 50, vatRate: '20' }];
    expect(await settle({ currency: 'EUR', lines })).toMatchObject({ totalGrossMinor: 12000 });
  });

  it('is not settled when neither a gross nor a line says what is owed', async () => {
    expect(await settle({ currency: 'EUR' })).toMatchObject({ settled: false, excessMinor: 0 });
  });
});
