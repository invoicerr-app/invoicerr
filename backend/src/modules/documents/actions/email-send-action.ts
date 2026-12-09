import { DocumentTypeDescriptor } from '../descriptors/types';
import { DocumentEventPublisher } from '../queue/document-events';
import { DocumentWebhookEmitter } from '../queue/document-webhooks';
import { DocumentActionQueueDispatcher } from '../queue/queue.constants';
import { ActionRegistry } from './action-registry';
import { asyncSendDescriptorFlags, runAsyncSendAction } from './async-send';
import { SendDocumentEmailDeps, sendDocumentInstanceEmail } from './send-document-email';

/** What an email-only "send" needs: the email deps plus the async-send engine's own. */
export interface EmailSendActionDeps extends SendDocumentEmailDeps {
  queueDispatcher: DocumentActionQueueDispatcher;
  /** See `async-send.ts`'s own `RunAsyncSendInput.events` header. */
  events?: DocumentEventPublisher;
  /** See `async-send.ts`'s own `RunAsyncSendInput.webhooks` header. */
  webhooks?: DocumentWebhookEmitter;
}

export interface EmailSendActionType {
  typeId: string;
  /** The type's own descriptor, read for the numbering and stock flags of the send. */
  descriptor: DocumentTypeDescriptor;
  /** How the email names the document ("Quote", "Purchase order"). */
  label: string;
}

/**
 * Registers a "send" that ALWAYS delivers by email, for a type whose recipient is one known party
 * (the quote's client, the purchase order's supplier), never through a company-configured transport
 * like the invoice. Asynchronous, built on `runAsyncSendAction` (async-send.ts); its `deliver()`
 * composes and sends a real email with the PDF attached through `sendDocumentInstanceEmail`
 * (send-document-email.ts). Lives in its own file so the generic async-send engine never depends on
 * the mail and PDF code.
 */
export function registerEmailSendAction(
  registry: ActionRegistry,
  type: EmailSendActionType,
  deps: EmailSendActionDeps,
): void {
  registry.register(type.typeId, 'send', async ({ companyId, documentId, data, params }) =>
    runAsyncSendAction({
      companyId,
      typeId: type.typeId,
      documentId,
      data,
      params,
      queueDispatcher: deps.queueDispatcher,
      events: deps.events,
      // See async-send.ts's own `RunAsyncSendInput.webhooks` header.
      webhooks: deps.webhooks,
      ...asyncSendDescriptorFlags(type.descriptor),
      deliver: async ({ companyId: c, document }) => {
        // `params.recipient` is already validated (required, non-empty text) by
        // DocumentsService.runAction before this handler, and therefore this `deliver` closure, ever
        // runs: the exact same trust boundary "save-draft" already has for `data`. Read from the
        // OUTER `params` (captured by this closure), not `ctx.params`: both are the same value (the
        // job payload round-trips `params` verbatim, queue.constants.ts).
        const recipient = params.recipient as string;
        return sendDocumentInstanceEmail(
          {
            mailService: deps.mailService,
            typeRegistry: deps.typeRegistry,
            referenceRegistry: deps.referenceRegistry,
            signingCertificates: deps.signingCertificates,
          },
          { companyId: c, typeId: type.typeId, document, recipient, label: type.label },
        );
      },
    }),
  );
}
