import { vi, type Mock } from 'vitest';

import { MailService } from '@/mail/mail.service';

import { buildPurchaseOrderDescriptor } from '../descriptors/purchase-order.descriptor';
import { buildQuoteDescriptor } from '../descriptors/quote.descriptor';
import { DocumentTypeRegistry } from '../descriptors/type-registry';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { ActionContext, ActionRegistry } from './action-registry';
import {
  AsyncSendDeliverContext,
  asyncSendDescriptorFlags,
  runAsyncSendAction,
  RunAsyncSendInput,
} from './async-send';
import { registerEmailSendAction } from './email-send-action';
import { sendDocumentInstanceEmail } from './send-document-email';

vi.mock('./async-send', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./async-send')>()),
  runAsyncSendAction: vi.fn().mockResolvedValue({ message: 'queued' }),
}));
vi.mock('./send-document-email', () => ({
  sendDocumentInstanceEmail: vi.fn().mockResolvedValue({ message: 'Email sent successfully' }),
}));

/**
 * The email-only "send" shared by the quote and the purchase order: proves each type gets its own
 * handler, wired to the async-send engine with its own descriptor flags, and that the delivery step
 * emails the document with the type's own label. The engines themselves are proven by
 * async-send.spec.ts and send-document-email.spec.ts.
 */
const TYPES = [
  { typeId: 'quote', descriptor: buildQuoteDescriptor(), label: 'Quote' },
  { typeId: 'purchase-order', descriptor: buildPurchaseOrderDescriptor(), label: 'Purchase order' },
];

function buildRegistry() {
  const deps = {
    mailService: {} as MailService,
    typeRegistry: new DocumentTypeRegistry(),
    referenceRegistry: new EntityReferenceRegistry(),
    queueDispatcher: { enqueueAction: vi.fn() },
  };
  const registry = new ActionRegistry();
  for (const type of TYPES) registerEmailSendAction(registry, type, deps);
  return { registry, deps };
}

describe('registerEmailSendAction', () => {
  afterEach(() => vi.clearAllMocks());

  it.each(TYPES)('registers "send" for $typeId and emails the document as "$label"', async (type) => {
    const { registry, deps } = buildRegistry();
    const handler = registry.resolve(type.typeId, 'send');
    expect(handler).toBeDefined();

    const params = { recipient: 'someone@example.com' };
    await handler?.({
      companyId: 'company-1',
      typeId: type.typeId,
      documentId: 'doc-1',
      data: { a: 1 },
      params,
    } as ActionContext);

    expect(runAsyncSendAction).toHaveBeenCalledTimes(1);
    const input = (runAsyncSendAction as Mock).mock.calls[0][0] as RunAsyncSendInput;
    expect(input).toMatchObject({
      companyId: 'company-1',
      typeId: type.typeId,
      documentId: 'doc-1',
      data: { a: 1 },
      params,
      queueDispatcher: deps.queueDispatcher,
      ...asyncSendDescriptorFlags(type.descriptor),
    });

    const document = { id: 'doc-1', status: 'sending' };
    await input.deliver({ companyId: 'company-1', document } as unknown as AsyncSendDeliverContext);

    expect(sendDocumentInstanceEmail).toHaveBeenCalledWith(
      expect.objectContaining({ mailService: deps.mailService, typeRegistry: deps.typeRegistry }),
      {
        companyId: 'company-1',
        typeId: type.typeId,
        document,
        recipient: 'someone@example.com',
        label: type.label,
      },
    );
  });
});
