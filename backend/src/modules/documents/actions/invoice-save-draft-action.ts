import { lockedStatusConflict } from '../descriptors/lifecycle';
import { DocumentWebhookEmitter } from '../queue/document-webhooks';
import { ActionRegistry } from './action-registry';
import { performSaveDraft } from './generic-actions';

/**
 * HISTORY (issue #468 closed this for good - kept for anyone doing archaeology on why this handler
 * once looked very different): the f6888eb2/d58caaa5 pair hard-blocked an UNRESOLVED BUYER COUNTRY at
 * every ISSUED-producing path of the pre-refonte engine (`issueInvoice`, `correctInvoice`, …) and then
 * closed the one path that could still slip past that guard - `editInvoice()` recomputing tax on an
 * ALREADY-ISSUED invoice with no country check at all. That engine no longer exists, but the SAME
 * shape of hole reopened here, one layer down: `invoice.descriptor.ts`'s "save-draft" transition is
 * `{ from: 'always', to: 'draft' }`, so nothing in the TYPE stopped it from demoting an ALREADY-SENT
 * invoice back to "draft" and rewriting it - only the country policy DATA narrowed `save-draft` to
 * `statuses: ["draft"]` (all five shipped files do, nothing forced a sixth to); a country's policy file
 * permitting "save-draft" unconditionally would have reopened the exact same under-charge shape (edit an already-sent invoice's client to
 * a country the resolver can no longer match and click Save: the record demoted to "draft" carrying
 * whatever was typed, no re-resolution, no block). This file used to plug THAT specific hole with a
 * narrow fix: re-run `runInvoiceCrossBorderTaxPreflight` whenever `ctx.currentStatus` was a real,
 * non-draft status, so a re-edit at least got the buyer country re-resolved before being persisted.
 *
 * Issue #468 replaced that narrow fix with the actual one: `invoice.descriptor.ts`'s "save-draft" now
 * declares `lockedStatuses` (every status but "draft"), so `documents.service.ts#runAction` refuses the
 * action outright - 409, before ANY handler runs - the moment `ctx.currentStatus !== 'draft'`. There is
 * therefore no re-edit left for this handler to ever see: the tax-preflight backstop above is
 * unreachable now, by construction, not merely by convention. The check right below is not a workaround
 * kept "just in case" - it is defense in depth (this file's own established discipline: a handler never
 * trusts the 409 guard alone) against a caller that reaches this handler WITHOUT going through
 * `runAction`'s gates, whether that is a coding mistake today or a future addition.
 */
export function registerInvoiceSaveDraftAction(
  registry: ActionRegistry,
  webhooks?: DocumentWebhookEmitter,
): void {
  registry.register('invoice', 'save-draft', async (ctx) => {
    // Same message `documents.service.ts#runAction` throws for the exact same reason - see this
    // function's own header for why this can only ever fire if a caller skipped `runAction`.
    if (ctx.documentId && ctx.currentStatus && ctx.currentStatus !== 'draft') {
      throw lockedStatusConflict('save-draft', 'invoice', ctx.currentStatus);
    }
    return performSaveDraft(
      ctx.companyId,
      'invoice',
      ctx.documentId,
      ctx.data,
      webhooks,
      // The CAS fix for the race a reviewer found on the #468 lock - see `performSaveDraft`'s own
      // header (generic-actions.ts) and `documents.service.ts#runAction`'s `allowedFromStatuses`
      // comment for the full "why". Without this, the 409 check just above (stale `ctx.currentStatus`)
      // was the ONLY guard - a concurrent "send" landing between that read and this write could still
      // demote an issued invoice back to "draft".
      ctx.allowedFromStatuses,
      ctx.referencedDocumentIds,
    );
  });
}
