import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  documentPayment: { findFirst: vi.fn(), create: vi.fn(), findUniqueOrThrow: vi.fn() },
}));

vi.mock('@/prisma/prisma.service', () => ({
  default: { $transaction: (run: (client: typeof tx) => unknown) => run(tx) },
}));
vi.mock('../payment-ledger/seal', () => ({
  lockPaymentLedger: vi.fn(),
  sealPendingPayments: vi.fn(),
  ledgerClock: vi.fn(async () => new Date('2026-12-22T12:00:10.000Z')),
}));

import { PAYMENT_REPLAY_WINDOW_MS, recordPayment } from './payments';

const input = {
  companyId: 'company-1',
  documentId: 'doc-1',
  amountMinor: 1000,
  currency: 'EUR',
  documentAmountMinor: 1000,
  paidAt: new Date('2026-12-22T11:59:00.000Z'),
};

const row = { ...input, id: 'payment-1', conversionRate: null };

describe('recordPayment - replayed request', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.documentPayment.create.mockResolvedValue(row);
    tx.documentPayment.findUniqueOrThrow.mockResolvedValue(row);
  });

  it('refuses an identical payment recorded within the window and writes nothing', async () => {
    tx.documentPayment.findFirst.mockResolvedValue({ id: 'payment-1' });

    await expect(recordPayment({ ...input, refuseReplay: true })).rejects.toBeInstanceOf(ConflictException);

    expect(tx.documentPayment.create).not.toHaveBeenCalled();
    expect(tx.documentPayment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          documentId: 'doc-1',
          amountMinor: 1000,
          paidAt: input.paidAt,
          method: null,
          note: null,
          createdAt: { gte: new Date(Date.parse('2026-12-22T12:00:10.000Z') - PAYMENT_REPLAY_WINDOW_MS) },
        }),
      }),
    );
  });

  it('records the payment when nothing identical was just recorded', async () => {
    tx.documentPayment.findFirst.mockResolvedValue(null);

    await recordPayment({ ...input, refuseReplay: true });

    expect(tx.documentPayment.create).toHaveBeenCalledTimes(1);
  });

  it('accepts a payment typed again after the identical one was cancelled', async () => {
    let cancelled = false;
    tx.documentPayment.findFirst.mockImplementation(async ({ where }) =>
      cancelled && where.reversedBy === null ? null : { id: 'payment-1' },
    );

    await expect(recordPayment({ ...input, refuseReplay: true })).rejects.toBeInstanceOf(ConflictException);
    cancelled = true;
    await recordPayment({ ...input, refuseReplay: true });

    expect(tx.documentPayment.create).toHaveBeenCalledTimes(1);
  });

  it('does not look for a replay for an internal caller', async () => {
    await recordPayment(input);

    expect(tx.documentPayment.findFirst).not.toHaveBeenCalled();
    expect(tx.documentPayment.create).toHaveBeenCalledTimes(1);
  });
});
