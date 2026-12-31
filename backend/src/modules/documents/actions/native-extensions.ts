import { ActionExtensionRegistry } from './action-extensions';
import { ActionRegistry } from './action-registry';
import { applyDateRecalc, registerDuplicateExtension } from './duplicate-extension';
import { withoutQuoteBilling } from './quote-invoicing-guard';
import { withDefaultDueDate } from './quote-to-invoice';

/**
 * Where a THIRD PARTY's extra actions get attached to an EXISTING type — none of this touches the
 * type's own descriptor factory above. Adding "duplicate" to quotes is exactly this one line, the
 * same way registering the quote type itself is exactly one line in buildDocumentTypeRegistry.
 *
 * Quotes and invoices share `dateRecalc`, for scheduled occurrences (schedules/) and manual copies.
 * Only the invoice takes its manual copy's due date from the payment terms: a quote's due date is its
 * validity, so it keeps the source's period. Nothing here wires "send" chaining onto "duplicate": see
 * duplicate-extension.ts's own header ("Why 'then send' does NOT live here"), that is
 * schedule-sweep-runner.ts's job.
 */
export function buildActionExtensionRegistry(actionRegistry: ActionRegistry): ActionExtensionRegistry {
  const registry = new ActionExtensionRegistry();
  const dateRecalc = {
    anchorField: 'issueDate',
    dependentFields: ['dueDate'],
    clearedLineFields: ['date'],
    missedDateLineField: 'date',
  };
  registerDuplicateExtension('quote', registry, actionRegistry, {
    dateRecalc,
    prepareManualCopy: async (_companyId, sourceData) =>
      applyDateRecalc(sourceData, new Date().toISOString().slice(0, 10), dateRecalc),
    availableWhen: ['draft', 'sent', 'send_failed', 'signed', 'accepted', 'refused'],
  });
  registerDuplicateExtension('invoice', registry, actionRegistry, {
    dateRecalc,
    detachCopy: withoutQuoteBilling,
    availableWhen: ['draft', 'validated', 'sent', 'send_failed', 'cancelled'],
    prepareManualCopy: async (companyId, sourceData) => {
      const today = new Date().toISOString().slice(0, 10);
      const redated = applyDateRecalc(sourceData, today, dateRecalc);
      return withDefaultDueDate(companyId, { ...redated, issueDate: today });
    },
  });
  return registry;
}
