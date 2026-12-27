import { ConflictException } from '@nestjs/common';

import { logger } from '@/logger/logger.service';

import { WebhookEvent } from '../../../../prisma/generated/prisma/client';

import { findOwnedDocument, updateDocumentStatus } from '../persistence';
import { dispatchDocumentWebhookSafely } from '../queue/dispatch-document-webhook';
import { DocumentWebhookEmitter } from '../queue/document-webhooks';
import { listOverReceivedLines } from '../reconciliation/over-receipt';
import { ActionRegistry } from './action-registry';
import { registerDeleteAction, registerSaveDraftAction } from './generic-actions';

/** The order the STORED receipt names, never the submitted data, which "record" does not persist. */
async function findReceivableOrder(companyId: string, receiptId: string) {
  const receipt = await findOwnedDocument(companyId, 'goods-receipt', receiptId);
  const orderId = (receipt.data as { purchaseOrder?: unknown } | null)?.purchaseOrder;
  if (typeof orderId !== 'string' || !orderId) return undefined;

  const order = await findOwnedDocument(companyId, 'purchase-order', orderId);
  if (order.status === 'cancelled') {
    throw new ConflictException(
      `This purchase order is "${order.status}": no goods receipt can be recorded against it.`,
    );
  }
  return order;
}

/** A warning only: the receipt is already recorded, so a failure here must not fail the request. */
async function recordedMessage(companyId: string, order: { id: string; data: unknown } | undefined) {
  if (!order) return 'Recorded.';
  try {
    const over = await listOverReceivedLines(companyId, order);
    return over.length > 0 ? `Recorded. More received than ordered: ${over.join(', ')}.` : 'Recorded.';
  } catch (error) {
    logger.error('Over-receipt check failed, the goods receipt stays recorded', {
      category: 'documents',
      details: { companyId, orderId: order.id, error: String(error) },
    });
    return 'Recorded.';
  }
}

/**
 * Registers the "goods-receipt" type's action IMPLEMENTATIONS — see goods-receipt.descriptor.ts's own
 * header for the full "why" behind every choice below. "save-draft" and "delete" are the exact same
 * generic mechanisms every other type here reuses (generic-actions.ts); "record" is the one bespoke
 * handler, a plain STATUS-ONLY write mirroring `received-invoice-actions.ts`'s own "approve"/"reject"
 * in every respect, webhook included: neither of those dispatches one either (only "receive"/"delete"
 * do, via the generic paths) — a plain terminal status flip with no new data, and no per-type webhook
 * this codebase's own event vocabulary (`WebhookEvent`, schema.prisma) has a fact-accurate member for
 * ("DOCUMENT_SENT" would misname a receipt that is never sent anywhere — see the descriptor's own
 * header), gets none here either, the same restraint `received-invoice-actions.ts` already shows.
 */
export function registerGoodsReceiptActions(
  registry: ActionRegistry,
  webhooks?: DocumentWebhookEmitter,
): void {
  registerSaveDraftAction(registry, 'goods-receipt', webhooks);

  registry.register('goods-receipt', 'record', async ({ companyId, documentId }) => {
    if (!documentId) {
      // Unreachable in practice — `availableWhen: ['draft']` already refuses this before the handler
      // runs (a never-saved record has no status to match) — but a handler never trusts that alone,
      // the same defensive posture every other action in this module already holds.
      throw new Error('Cannot record a goods receipt that has not been saved yet.');
    }

    // `fromStatuses: ['draft']` (RECORD_TRANSITIONS, goods-receipt.descriptor.ts) — two concurrent
    // "record" calls on the same draft would otherwise both pass the earlier `availableWhen: ['draft']`
    // read and both flip the status; the compare-and-swap makes the second one a named 409 instead of a
    // silently-repeated recording.
    const order = await findReceivableOrder(companyId, documentId);
    const document = await updateDocumentStatus(companyId, 'goods-receipt', documentId, 'recorded', {
      fromStatuses: ['draft'],
    });
    return { document, changed: true, message: await recordedMessage(companyId, order) };
  });

  // Status-only write: the number and data stay, and the three-way match counts "recorded" only.
  registry.register('goods-receipt', 'cancel-receipt', async ({ companyId, documentId }) => {
    if (!documentId) {
      throw new Error('Cannot cancel a goods receipt that has not been saved yet.');
    }

    const document = await updateDocumentStatus(companyId, 'goods-receipt', documentId, 'cancelled', {
      fromStatuses: ['recorded'],
    });
    await dispatchDocumentWebhookSafely(
      webhooks,
      WebhookEvent.DOCUMENT_CANCELLED,
      companyId,
      'goods-receipt',
      document,
      {
        failureMessage:
          'Failed to dispatch a DOCUMENT_CANCELLED webhook - the goods receipt was still cancelled',
      },
    );
    return { document, changed: true, message: 'Cancelled.' };
  });

  // See the descriptor's own header on why this is restricted to "draft" only.
  registerDeleteAction(registry, 'goods-receipt', webhooks);
}
