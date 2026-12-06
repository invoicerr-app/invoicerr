import { WebhookEvent } from '../../../../prisma/generated/prisma/client';

import { ClientsService } from '@/modules/clients/clients.service';

import { deleteDocument, findOwnedDocument, upsertDocument } from '../persistence';
import { DocumentWebhookEmitter } from '../queue/document-webhooks';
import { dispatchDocumentWebhookSafely } from '../queue/dispatch-document-webhook';
import { ActionRegistry } from './action-registry';

/**
 * The actual "save-draft" WORK: persist `data` under status "draft", creating a new instance the
 * first time this runs for a given record, and fire `DOCUMENT_CREATED` on that first time only.
 * Extracted from `registerSaveDraftAction` below so `invoice-actions.ts` can
 * reuse the exact same persistence + webhook mechanics from its OWN "save-draft" handler — one that
 * needs to run one extra check first (see that file's own comment) — without duplicating this glue.
 * Nothing here reads a single NATIVE field of `data`, which is exactly why one function still covers
 * every document type regardless of which caller invokes it.
 *
 * Custom fields — a company's OWN custom field definitions
 * (company-custom-fields/) are NOT validated here (an earlier revision of this branch did, as the
 * generic write seam every "save-draft" shares): they are wired straight into
 * `documents.service.ts#runAction`'s own `fields`/`validateAgainstDescriptor` pass instead, right
 * alongside the country field overlay (`company-custom-fields/persistence.ts#applyCompanyCustomFieldsView`,
 * called from `runAction` itself). `runAction` is the ONE place any document action ever actually
 * runs — this handler included, `credit-note-actions.ts`'s and `invoice-actions.ts`'s own "save-draft"
 * handlers included — so a check placed there covers every action a document has, "send" included,
 * not merely "save-draft": a check repeated here as well would be strictly redundant.
 *
 * `fromStatuses` - the CAS fix for the race a reviewer found on the #468 lock: `runAction` only ever
 * CHECKED `currentStatus` against `lockedStatuses` before this handler ran; nothing stopped the WRITE
 * below from still firing if the record moved on (a concurrent "send", an OTP signature) in the
 * `await`s between that check and this call. Every caller of this function now passes
 * `ctx.allowedFromStatuses` (`documents.service.ts#runAction`'s own header) straight through to
 * `upsertDocument`, which turns this into a genuine compare-and-swap (persistence.ts's own
 * `updateManyConditionally`) instead of an unconditional `update` - a status that moved on since the
 * read now throws a 409, the row stays exactly as it was. `undefined` (a type with no declared
 * `statuses`, or a direct test call that predates this fix) preserves the previous, unconditional
 * write - see `upsertDocument`'s own header for why that stays safe as a fallback.
 */
export async function performSaveDraft(
  companyId: string,
  typeId: string,
  documentId: string | undefined,
  data: Record<string, unknown>,
  webhooks?: DocumentWebhookEmitter,
  fromStatuses?: string[],
  referencedDocumentIds?: string[],
) {
  const creating = !documentId;
  const document = referencedDocumentIds?.length
    ? await upsertDocument(companyId, typeId, documentId, 'draft', data, fromStatuses, {
        referencedDocumentIds,
      })
    : await upsertDocument(companyId, typeId, documentId, 'draft', data, fromStatuses);
  if (creating) {
    await dispatchDocumentWebhookSafely(
      webhooks,
      WebhookEvent.DOCUMENT_CREATED,
      companyId,
      typeId,
      document,
      {
        failureMessage: 'Failed to dispatch a DOCUMENT_CREATED webhook — the document was still created',
      },
    );
  }
  return { document, changed: true };
}

/**
 * "save-draft": persist `data` under status "draft", creating a new instance the first time this
 * runs for a given record. Legitimately shared by every document type this branch has (quote,
 * credit note, expense, received-invoice): persisting a draft's field values has nothing to do with
 * WHERE the document eventually travels, unlike "send" below. The INVOICE is the one exception —
 * `invoice-actions.ts` registers its own "save-draft" handler instead of calling this (see that
 * file's own comment) because re-editing an already-issued invoice back into
 * a draft needs one extra, invoice-specific check this generic function has no business knowing
 * about; it still calls `performSaveDraft` above for the actual persistence, so the two never drift.
 *
 * `webhooks` is OPTIONAL, the same "no capability, no effect" posture
 * `async-send.ts`'s own `webhooks` field holds — fires `DOCUMENT_CREATED` exactly once per record,
 * the FIRST time this runs for it (`documentId` absent on entry — `upsertDocument` branches on the
 * exact same test to decide create vs. update, so this reuses that same signal rather than
 * re-deriving "was this a create" from the result). Never on an ordinary re-save of an existing
 * draft: a "save-draft" replayed for the same record is an UPDATE, not a new fact.
 */
export function registerSaveDraftAction(
  registry: ActionRegistry,
  typeId: string,
  webhooks?: DocumentWebhookEmitter,
): void {
  registry.register(
    typeId,
    'save-draft',
    async ({ companyId, documentId, data, allowedFromStatuses, referencedDocumentIds }) =>
      performSaveDraft(
        companyId,
        typeId,
        documentId,
        data,
        webhooks,
        allowedFromStatuses,
        referencedDocumentIds,
      ),
  );
}

/**
 * "delete": permanently removes an instance — generic for the exact same reason "save-draft" is:
 * nothing here reads a single field of `data`, so one function covers every document type that opts
 * in. The quote, invoice, credit note and purchase order offer it on drafts only: once a document is
 * numbered it is corrected (cancel, credit note), never removed, and `deleteDocument` refuses a
 * numbered record, or one another document or a recurrence still depends on, whatever its status.
 *
 * `webhooks` — same optional posture as `registerSaveDraftAction` above.
 * `deleteDocument` (persistence.ts) returns the row AS IT WAS the instant before removal — the only
 * possible value for `document` in a `DOCUMENT_DELETED` payload, since the row no longer exists to
 * re-read afterward.
 */
export function registerDeleteAction(
  registry: ActionRegistry,
  typeId: string,
  webhooks?: DocumentWebhookEmitter,
): void {
  registry.register(typeId, 'delete', async ({ companyId, documentId, currentStatus }) => {
    if (!documentId || !currentStatus) {
      // Unreachable in practice — the descriptor's own `availableWhen` already refuses this before
      // the handler runs (a never-saved record has no status to match) — but a handler never trusts
      // that alone, the same discipline duplicate-extension.ts documents.
      throw new Error(`Cannot delete a "${typeId}" document that has not been saved yet.`);
    }

    const document = await deleteDocument(companyId, typeId, documentId, currentStatus);
    await dispatchDocumentWebhookSafely(
      webhooks,
      WebhookEvent.DOCUMENT_DELETED,
      companyId,
      typeId,
      document,
      {
        failureMessage: 'Failed to dispatch a DOCUMENT_DELETED webhook — the document was still deleted',
      },
    );
    return { changed: true, message: 'Deleted.' };
  });
}

/**
 * The QUOTE's OWN "recipient" params-default resolver — NOT a generic "how any document type sends"
 * mechanism, even though it lives in this "generic-actions.ts" file and even though its shape (a
 * registry, a typeId parameter) looks exactly as reusable as `registerSaveDraftAction` above. What it
 * pre-fills (a typed "recipient" param) used to be paired with this file's own `registerEmailSendAction`
 * — the quote's unconditional, synchronous email send — which the async-send queue replaced with the
 * asynchronous two-phase shape every type with a "send" now shares (actions/async-send.ts); see
 * quote-actions.ts for where "send" itself is registered today. This resolver survives that change
 * UNCHANGED: pre-filling a typed recipient from the document's own client has nothing to do with
 * whether the actual delivery is synchronous or queued.
 *
 * `fieldKey` (default `'client'`, every pre-existing caller's own behavior unchanged) is WHICH of the
 * document's own top-level fields carries the counterparty id to look up — added for
 * `purchase-order.descriptor.ts`'s own `supplier` field (`actions/purchase-order-actions.ts` calls this
 * with `'supplier'`): a purchase order addresses its recipient under a DIFFERENT key than "client" (see
 * that descriptor's own header on why — `client-reference.provider.ts`'s "client" entity deliberately
 * EXCLUDES pure suppliers from its own search, so a purchase order cannot reuse that same field key),
 * but the resolver logic itself (look up the referenced `Client`, pre-fill its contact email) is
 * identical either way — `Client.contactEmail` means the same thing regardless of which document field
 * pointed at the row. `clientsService.getClientById` never filters by `isSupplier` in either direction
 * (see that field's own schema comment: "resolve never filters"), so this needs no other change to
 * serve a "supplier" field.
 *
 * BEFORE reusing this for a new document type: ask whether that type's delivery is genuinely,
 * unconditionally "always email" the way the quote's (and now the purchase order's) is — a signed
 * document going to one known counterparty by email is a defensible default. The moment delivery could
 * plausibly depend on configuration, jurisdiction, or a company setting, it needs its own mechanism
 * reading that configuration (invoice-actions.ts is the template for that shape), not this one.
 * documents.service.spec.ts's "quote and invoice use a different send path" coverage is the test that
 * is meant to go red the day this guidance is ignored.
 */
export function registerEmailRecipientDefaultFromClient(
  registry: ActionRegistry,
  typeId: string,
  clientsService: ClientsService,
  fieldKey = 'client',
): void {
  registry.registerParamsDefaults(typeId, 'send', async ({ companyId, data }) => {
    const clientId = typeof data[fieldKey] === 'string' ? (data[fieldKey] as string) : undefined;
    if (!clientId) return {};
    const client = await clientsService.getClientById(companyId, clientId);
    return client?.contactEmail ? { recipient: client.contactEmail } : {};
  });
}

/**
 * The "record-payment" params-dialog pre-fill shared by every type that records payments against
 * its own records (the invoice and the received invoice): `paidAt` defaults to NOW and `currency` to
 * the record's OWN currency, read from the CURRENT record. Best-effort, like
 * `registerEmailRecipientDefaultFromClient` above: a resolver failing to run still opens the dialog,
 * just empty. See each caller's own comment for why its type needs it.
 */
export function registerRecordPaymentParamsDefaults(registry: ActionRegistry, typeId: string): void {
  registry.registerParamsDefaults(typeId, 'record-payment', async ({ companyId, documentId }) => {
    if (!documentId) return {};
    const document = await findOwnedDocument(companyId, typeId, documentId);
    const currency = (document.data as Record<string, unknown> | null)?.currency;
    return {
      paidAt: new Date().toISOString(),
      ...(typeof currency === 'string' ? { currency } : {}),
    };
  });
}
