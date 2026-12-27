import { vi, type Mock } from 'vitest';
import { ConflictException } from '@nestjs/common';

import * as persistence from '../persistence';
import * as settings from '../reconciliation/reconciliation-settings';
import { ActionRegistry } from './action-registry';
import { registerGoodsReceiptActions } from './goods-receipt-actions';

vi.mock('../persistence');
vi.mock('../reconciliation/reconciliation-settings');

/**
 * Purchase orders & goods receipts, second pass (three-way match) — proves
 * the goods receipt's own bespoke handler ("record")
 * plus the two generic ones it wires (`save-draft`/`delete`, generic-actions.ts's own job to prove —
 * not re-proven here, only that this file actually registers them under the right id).
 */
describe('registerGoodsReceiptActions', () => {
  // The mocked `persistence` module's `vi.fn()`s otherwise accumulate call counts ACROSS tests in
  // this file (no `clearMocks`/`resetMocks` in the jest config) — the concurrency test below counts
  // calls, so a leftover call from an earlier test would read as a phantom duplicate write.
  afterEach(() => vi.resetAllMocks());

  const orderedLines = [{ description: 'Widget', quantity: 10, unitPrice: 25 }];

  /** The stored receipt names order "po1", which is in `orderStatus`. */
  function seedOrder(orderStatus: string, receivedSoFar: number[] = []) {
    (persistence.findOwnedDocument as Mock).mockImplementation(async (_companyId: string, typeId: string) =>
      typeId === 'purchase-order'
        ? { id: 'po1', status: orderStatus, data: { lines: orderedLines } }
        : { id: 'gr1', status: 'draft', data: { purchaseOrder: 'po1' } },
    );
    (persistence.listAllDocuments as Mock).mockResolvedValue(
      receivedSoFar.map((quantityReceived) => ({
        data: { lines: [{ description: 'Widget', quantityReceived }] },
      })),
    );
    (settings.getReconciliationSettings as Mock).mockResolvedValue({ tolerancePercent: 2 });
  }

  const record = () =>
    buildRegistry().resolve('goods-receipt', 'record')!({
      companyId: 'c1',
      typeId: 'goods-receipt',
      documentId: 'gr1',
      data: {},
      params: {},
    });

  function buildRegistry() {
    const registry = new ActionRegistry();
    registerGoodsReceiptActions(registry);
    return registry;
  }

  it('registers save-draft, record, cancel-receipt, and delete', () => {
    const registry = buildRegistry();
    expect(registry.resolve('goods-receipt', 'save-draft')).toBeDefined();
    expect(registry.resolve('goods-receipt', 'record')).toBeDefined();
    expect(registry.resolve('goods-receipt', 'delete')).toBeDefined();
  });

  it('"cancel-receipt" flips a recorded receipt to "cancelled" via a status-only write', async () => {
    const updateDocumentStatus = persistence.updateDocumentStatus as Mock;
    updateDocumentStatus.mockResolvedValue({ id: 'gr1', status: 'cancelled' });

    const handler = buildRegistry().resolve('goods-receipt', 'cancel-receipt')!;
    const result = await handler({
      companyId: 'c1',
      typeId: 'goods-receipt',
      documentId: 'gr1',
      data: {},
      params: {},
    });

    expect(updateDocumentStatus).toHaveBeenCalledWith('c1', 'goods-receipt', 'gr1', 'cancelled', {
      fromStatuses: ['recorded'],
    });
    expect(result.document).toEqual({ id: 'gr1', status: 'cancelled' });
  });

  describe('record', () => {
    it('throws for a never-saved record (defensive — availableWhen already refuses this)', async () => {
      const registry = buildRegistry();
      const handler = registry.resolve('goods-receipt', 'record')!;
      await expect(
        handler({ companyId: 'c1', typeId: 'goods-receipt', data: {}, params: {} }),
      ).rejects.toThrow(/has not been saved yet/);
    });

    it('refuses a cancelled purchase order with a 409 naming its status, writing nothing', async () => {
      seedOrder('cancelled');

      await expect(record()).rejects.toThrow(ConflictException);
      await expect(record()).rejects.toThrow(/cancelled/);
      expect(persistence.updateDocumentStatus).not.toHaveBeenCalled();
    });

    it.each(['draft', 'sending', 'sent', 'send_failed'])('accepts a "%s" purchase order', async (status) => {
      seedOrder(status, [10]);
      (persistence.updateDocumentStatus as Mock).mockResolvedValue({ id: 'gr1', status: 'recorded' });

      await expect(record()).resolves.toMatchObject({ changed: true, message: 'Recorded.' });
    });

    it('warns, without blocking, when all recorded receipts exceed what was ordered', async () => {
      seedOrder('sent', [500, 10]);
      (persistence.updateDocumentStatus as Mock).mockResolvedValue({ id: 'gr1', status: 'recorded' });

      await expect(record()).resolves.toMatchObject({
        changed: true,
        message: 'Recorded. More received than ordered: Widget (510 for 10).',
      });
      expect(persistence.listAllDocuments).toHaveBeenCalledWith('c1', {
        typeId: 'goods-receipt',
        status: ['recorded'],
        dataEquals: { purchaseOrder: 'po1' },
      });
    });

    it('stays recorded when the over-receipt check itself fails', async () => {
      seedOrder('sent');
      (persistence.listAllDocuments as Mock).mockRejectedValue(new Error('too many rows'));
      (persistence.updateDocumentStatus as Mock).mockResolvedValue({ id: 'gr1', status: 'recorded' });

      await expect(record()).resolves.toMatchObject({ changed: true, message: 'Recorded.' });
    });

    it('flips the status to "recorded" via a plain status-only write, no data rewrite', async () => {
      seedOrder('sent');
      const updateDocumentStatus = persistence.updateDocumentStatus as Mock;
      updateDocumentStatus.mockResolvedValue({ id: 'gr1', status: 'recorded' });

      const registry = buildRegistry();
      const handler = registry.resolve('goods-receipt', 'record')!;
      const result = await handler({
        companyId: 'c1',
        typeId: 'goods-receipt',
        documentId: 'gr1',
        data: {},
        params: {},
      });

      expect(updateDocumentStatus).toHaveBeenCalledWith('c1', 'goods-receipt', 'gr1', 'recorded', {
        fromStatuses: ['draft'],
      });
      expect(result.changed).toBe(true);
      expect(result.document).toEqual({ id: 'gr1', status: 'recorded' });
    });

    it('two concurrent "record" calls on the same draft: the loser gets the 409 persistence.ts raises on a lost compare-and-swap', async () => {
      seedOrder('sent');
      let calls = 0;
      (persistence.updateDocumentStatus as Mock).mockImplementation(async () => {
        calls += 1;
        if (calls === 1) return { id: 'gr1', status: 'recorded' };
        throw new ConflictException('Document "gr1" is no longer in one of the expected statuses.');
      });

      const registry = buildRegistry();
      const handler = registry.resolve('goods-receipt', 'record')!;
      const call = () =>
        handler({ companyId: 'c1', typeId: 'goods-receipt', documentId: 'gr1', data: {}, params: {} });

      const results = await Promise.allSettled([call(), call()]);

      // Which of the two literally wins is a scheduling detail — what matters is that EXACTLY one
      // does, never both and never neither.
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
      expect(persistence.updateDocumentStatus).toHaveBeenCalledTimes(2);
    });
  });
});
