import { listAllDocuments } from '../persistence';
import { getReconciliationSettings } from './reconciliation-settings';
import { extractGoodsReceiptLines, extractPricedLines } from './resolve-received-invoice-reconciliation';
import { computeThreeWayMatch } from './three-way-match';

/** One entry per order line that all its recorded receipts together exceed, e.g. "Widget (510 for 10)". */
export async function listOverReceivedLines(
  companyId: string,
  purchaseOrder: { id: string; data: unknown },
): Promise<string[]> {
  const [receipts, { tolerancePercent }] = await Promise.all([
    listAllDocuments(companyId, {
      typeId: 'goods-receipt',
      status: ['recorded'],
      dataEquals: { purchaseOrder: purchaseOrder.id },
    }),
    getReconciliationSettings(companyId),
  ]);
  // With no invoice lines, over-receipt is the only thing left that can put a line under review.
  return computeThreeWayMatch({
    purchaseOrderLines: extractPricedLines(purchaseOrder.data),
    receiptLineSets: receipts.map((receipt) => extractGoodsReceiptLines(receipt.data)),
    invoiceLines: [],
    tolerancePercent,
  })
    .lines.filter((line) => line.verdict === 'to-review')
    .map((line) => `${line.description} (${line.quantityReceived} for ${line.quantityOrdered})`);
}
