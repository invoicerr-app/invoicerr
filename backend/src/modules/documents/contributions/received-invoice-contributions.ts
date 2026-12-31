import { buildReceivedInvoiceDescriptor } from '../descriptors/received-invoice.descriptor';
import { resolveDateFieldKey } from '../list-filters';
import { listAllDocuments } from '../persistence';
import { isCreditNote } from '../received-invoices/document-kind';
import { ContributionHandler, ContributionRegistry } from './contribution-registry';
import { currencyBucketOf, withConsolidation } from './currency-consolidation';
import { restrictToPeriod } from './period';
import { MetricWidget, MetricWidgetLink } from './widgets';

/** `data.grossAmount` if it is actually a number, 0 otherwise — the same "a still-being-filled
 *  record is a normal state to aggregate over, not an error" rule expense-contributions.ts's own
 *  `expenseAmount` applies to a missing amount (see received-invoice.descriptor.ts's own header on
 *  why every money field here is optional: a plain scanned PDF may carry no extracted amount at
 *  all). */
function grossAmount(data: Record<string, unknown>): number {
  return typeof data.grossAmount === 'number' ? data.grossAmount : 0;
}

/** The received invoice's own `issueDate` field - resolvable (`list-filters.ts#resolveDateFieldKey`)
 *  even though it is OPTIONAL on this type (a plain scanned PDF may carry no extracted date at all,
 *  same reasoning as `grossAmount` above): a record with no readable date is simply excluded once a
 *  period is set, the exact same "can't honestly be placed in ANY range" rule
 *  `date-params.ts#dateValueInRange` already applies for `GET /documents`'s own filter - never
 *  guessed into either side of the boundary. */
const RECEIVED_INVOICE_DATE_FIELD_KEY = resolveDateFieldKey(buildReceivedInvoiceDescriptor());

/**
 * DASHBOARD: "received invoices pending" — a COUNT of every instance still at "received" (i.e., not
 * yet approved or rejected — see received-invoice.descriptor.ts's own lifecycle), plus, when at
 * least one of them carries a `grossAmount`, one additional metric PER CURRENCY actually present
 * among them. The count metric carries no `unit` (it is a count, not a sum) and is never excluded
 * from the response even when every pending record has an unset amount — "0 recorded so far" is
 * still a real, useful fact for an empty-looking dashboard.
 */
export const buildReceivedInvoiceDashboardWidgets: ContributionHandler = async ({ companyId, period }) => {
  // "received" pushed into SQL, paged until exhausted: both the count and the per-currency sums
  // below are aggregates over every pending received invoice. Filtering a capped page in memory made
  // a supplier invoice awaiting review for a long time drop out of the pending count and out of the
  // amount due — the oldest ones first, which are exactly the ones a reviewer needs to see.
  const allPending = await listAllDocuments(companyId, {
    typeId: 'received-invoice',
    status: ['received'],
  });
  // Restricted by the type's own resolved date field once a period is set (issue #418) - `allPending`
  // itself, unchanged, whenever no period is set (`restrictToPeriod`'s own header).
  const pending = restrictToPeriod(allPending, period, RECEIVED_INVOICE_DATE_FIELD_KEY);

  const pendingLink: MetricWidgetLink = { typeId: 'received-invoice', status: ['received'], ...period };
  const countMetric: MetricWidget = {
    id: 'received-invoice:pending-count',
    kind: 'metric',
    label: 'Received invoices pending review',
    value: pending.length,
    link: pendingLink,
  };

  const totalsByCurrency = new Map<string, number>();
  for (const invoice of pending) {
    const data = (invoice.data ?? {}) as Record<string, unknown>;
    if (typeof data.grossAmount !== 'number') continue; // no amount recorded yet — nothing to sum
    if (isCreditNote(data)) continue; // not an amount to pay; offsetting it is not modelled
    const currency = currencyBucketOf(data);
    totalsByCurrency.set(currency, (totalsByCurrency.get(currency) ?? 0) + grossAmount(data));
  }

  if (totalsByCurrency.size === 0) return [countMetric];

  // Sorted by currency code so the response is deterministic across calls/tests — same convention as
  // expense-contributions.ts's own identical sort, for the same reason (no "primary" currency here).
  const amountMetrics: MetricWidget[] = [...totalsByCurrency.entries()]
    .sort(([currencyA], [currencyB]) => currencyA.localeCompare(currencyB))
    .map(([currency, total]) => ({
      id: `received-invoice:pending-amount:${currency}`,
      kind: 'metric',
      label: `Received invoices pending (${currency})`,
      unit: currency,
      value: Number(total.toFixed(2)),
      link: pendingLink,
    }));

  return [countMetric, ...amountMetrics];
};

/**
 * Wraps `buildReceivedInvoiceDashboardWidgets` with multi-currency consolidation, through the same
 * `withConsolidation` (currency-consolidation.ts) as expense-contributions.ts: purely ADDITIVE over
 * the base handler's own output, and a no-op whenever no `referenceCurrency` is configured or a rate
 * is missing. The count metric carries no `unit`, so it is never consolidated.
 */
const buildReceivedInvoiceDashboardWidgetsWithConsolidation: ContributionHandler = withConsolidation(
  buildReceivedInvoiceDashboardWidgets,
  () => ({
    id: 'received-invoice:pending-amount:consolidated',
    label: 'Received invoices pending (consolidated, converted)',
  }),
);

export function registerReceivedInvoiceContributions(registry: ContributionRegistry): void {
  registry.register('received-invoice', 'dashboard', buildReceivedInvoiceDashboardWidgetsWithConsolidation);
}

// Re-exported for tests that want to prove the arithmetic directly — same convention
// expense-contributions.ts's own bottom export follows.
export { grossAmount };
