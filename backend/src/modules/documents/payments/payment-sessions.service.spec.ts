import { vi, type Mock } from 'vitest';
import { ConflictException, NotFoundException, NotImplementedException } from '@nestjs/common';

import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { DocumentsService } from '../documents.service';
import * as paymentMethodsPersistence from '../payment-methods/persistence';
import { PaymentProviderRegistry } from './payment-provider-registry';
import * as persistence from './payment-sessions.persistence';
import { PaymentSessionsService } from './payment-sessions.service';
import { PaymentWebhookVerificationError } from './provider';

/** `./payment-sessions.persistence` fully mocked — it reaches Prisma directly, the same discipline
 *  `bank-reconciliation.service.spec.ts`'s own header holds for its sibling `./persistence`.
 *  `DocumentsService`/`ChannelCredentialsService`/`PaymentProviderRegistry` are never constructed for
 *  real either: a bare object exposing only the methods this service actually calls, the exact same
 *  "mock the methods actually called, not the whole class" shape that file's own header documents. */
vi.mock('./payment-sessions.persistence');

// Issue #416 ("payment methods per client") - `../payment-methods/persistence` reaches Prisma
// directly too (`isMethodAllowedForClient`), same reason as above. Defaulted to "always allowed" so
// every PRE-EXISTING test in this file (none of which sets `data.client`) keeps passing unchanged;
// the restriction's own behaviour is proven in the dedicated describe block below, which overrides
// this per test.
vi.mock('../payment-methods/persistence');

const createCheckoutSession = persistence.createCheckoutSession as Mock;
const findPendingSessionForDocument = persistence.findPendingSessionForDocument as Mock;
const claimSessionForCompletion = persistence.claimSessionForCompletion as Mock;
const attachSessionPayment = persistence.attachSessionPayment as Mock;
const releaseSessionClaim = persistence.releaseSessionClaim as Mock;
const markSessionFailed = persistence.markSessionFailed as Mock;
const resolveCompanyPaymentProviderId = persistence.resolveCompanyPaymentProviderId as Mock;
const isMethodAllowedForClient = paymentMethodsPersistence.isMethodAllowedForClient as Mock;

function buildService() {
  const documentsService = {
    getDocument: vi.fn(),
    getSettlement: vi.fn(),
    runAction: vi.fn(),
  };
  const channelCredentials = {
    resolveActive: vi.fn(),
    listActiveProviderIds: vi.fn().mockResolvedValue(['stripe']),
  };
  const provider = { id: 'stripe', createCheckoutSession: vi.fn(), parseWebhookEvent: vi.fn() };
  const providerRegistry = {
    resolve: vi.fn().mockReturnValue(provider),
    list: vi.fn().mockReturnValue(['stripe', 'mollie', 'paypal']),
  };

  const service = new PaymentSessionsService(
    documentsService as unknown as DocumentsService,
    channelCredentials as unknown as ChannelCredentialsService,
    providerRegistry as unknown as PaymentProviderRegistry,
  );
  return { service, documentsService, channelCredentials, provider, providerRegistry };
}

/** One claimed `PaymentCheckoutSession` row, with only the fields these webhook tests read. Pass
 *  `overrides` for the cross-tenant cases (another company, another document). */
function sessionClaim(overrides: Record<string, unknown> = {}) {
  return {
    id: 'session-1',
    companyId: 'company-1',
    documentId: 'inv-1',
    providerId: 'stripe',
    providerSessionId: 'cs_1',
    amountMinor: 12000,
    currency: 'EUR',
    ...overrides,
  };
}

/** Drives a "checkout.failed" delivery end to end. Shared by the same-company test and the
 *  cross-tenant one so the two do not carry the same eight setup lines twice. */
async function deliverFailedCheckout(companyId: string, secret: string, providerSessionId: string) {
  const built = buildService();
  built.channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: secret } });
  built.provider.parseWebhookEvent.mockReturnValue({ type: 'checkout.failed', providerSessionId });
  const result = await built.service.handleWebhookEvent(companyId, 'stripe', 'body', {
    'stripe-signature': 'sig',
  });
  return { ...built, result };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Issue #416's own default - see this file's own header on `vi.mock('../payment-methods/persistence')`.
  isMethodAllowedForClient.mockResolvedValue(true);
  resolveCompanyPaymentProviderId.mockResolvedValue(null);
});

describe('PaymentSessionsService.createInvoiceCheckoutSession', () => {
  const INPUT = {
    successUrl: 'https://app.example.com/portal?payment=success',
    cancelUrl: 'https://app.example.com/portal?payment=cancelled',
  };

  it('refuses an invoice that is not "sent" — a NAMED 409, never a session opened', async () => {
    const { service, documentsService, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({ id: 'inv-1', status: 'draft', data: {} });

    await expect(service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(provider.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('refuses an already fully-settled invoice', async () => {
    const { service, documentsService } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 0 }, payments: [] });

    await expect(service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('refuses when this company has no payment provider connected — 501, never invents a session', async () => {
    const { service, documentsService, channelCredentials, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 12000 } });
    channelCredentials.resolveActive.mockResolvedValue(null);

    await expect(service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT)).rejects.toBeInstanceOf(
      NotImplementedException,
    );
    expect(provider.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('reuses an existing PENDING session when the amount/currency still match', async () => {
    const { service, documentsService, channelCredentials, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      displayNumber: 'INV-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 12000 } });
    channelCredentials.resolveActive.mockResolvedValue({ config: { secretKey: 'sk' } });
    findPendingSessionForDocument.mockResolvedValue({
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_old',
      amountMinor: 12000,
      currency: 'EUR',
    });

    const result = await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(result).toEqual({ checkoutUrl: 'https://checkout.stripe.com/pay/cs_old' });
    expect(provider.createCheckoutSession).not.toHaveBeenCalled();
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it('opens a FRESH session when a pending one exists but quotes a DIFFERENT (stale) amount', async () => {
    const { service, documentsService, channelCredentials, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      displayNumber: 'INV-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 8000 } });
    channelCredentials.resolveActive.mockResolvedValue({ config: { secretKey: 'sk' } });
    findPendingSessionForDocument.mockResolvedValue({
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_old',
      amountMinor: 12000, // stale — a partial payment has since reduced the balance
      currency: 'EUR',
    });
    provider.createCheckoutSession.mockResolvedValue({
      providerSessionId: 'cs_new',
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_new',
    });
    createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://checkout.stripe.com/pay/cs_new' });

    const result = await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(result).toEqual({ checkoutUrl: 'https://checkout.stripe.com/pay/cs_new' });
    // The amount handed to the provider — and persisted — is the FRESH figure, never the stale one.
    expect(provider.createCheckoutSession).toHaveBeenCalledWith(
      { secretKey: 'sk' },
      expect.objectContaining({ amountMinor: 8000, currency: 'EUR' }),
    );
    expect(createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: 8000, providerSessionId: 'cs_new' }),
    );
  });

  it('opens a session with the fresh outstanding amount when none is pending', async () => {
    const { service, documentsService, channelCredentials, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      displayNumber: 'INV-2026-014',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 15000 } });
    channelCredentials.resolveActive.mockResolvedValue({ config: { secretKey: 'sk_test' } });
    findPendingSessionForDocument.mockResolvedValue(null);
    provider.createCheckoutSession.mockResolvedValue({
      providerSessionId: 'cs_new',
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_new',
    });
    createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://checkout.stripe.com/pay/cs_new' });

    const result = await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(result).toEqual({ checkoutUrl: 'https://checkout.stripe.com/pay/cs_new' });
    expect(provider.createCheckoutSession).toHaveBeenCalledWith(
      { secretKey: 'sk_test' },
      expect.objectContaining({
        amountMinor: 15000,
        currency: 'EUR',
        description: 'Invoice INV-2026-014',
        successUrl: INPUT.successUrl,
        cancelUrl: INPUT.cancelUrl,
        metadata: { companyId: 'company-1', documentId: 'inv-1' },
      }),
    );
  });
});

describe('PaymentSessionsService.createInvoiceCheckoutSession — provider selection', () => {
  const INPUT = {
    successUrl: 'https://app.example.com/portal?payment=success',
    cancelUrl: 'https://app.example.com/portal?payment=cancelled',
  };

  it('falls back to "stripe" when the company never chose a provider (Company.paymentProviderId null)', async () => {
    const { service, documentsService, channelCredentials, providerRegistry } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 5000 } });
    channelCredentials.resolveActive.mockResolvedValue({ config: { secretKey: 'sk' } });
    findPendingSessionForDocument.mockResolvedValue(null);
    resolveCompanyPaymentProviderId.mockResolvedValue(null);

    const stripeProvider = { id: 'stripe', createCheckoutSession: vi.fn(), parseWebhookEvent: vi.fn() };
    stripeProvider.createCheckoutSession.mockResolvedValue({
      providerSessionId: 'cs_1',
      checkoutUrl: 'https://x',
    });
    providerRegistry.resolve.mockImplementation((id: string) =>
      id === 'stripe' ? stripeProvider : undefined,
    );
    createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://x' });

    await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(providerRegistry.resolve).toHaveBeenCalledWith('stripe');
    expect(channelCredentials.resolveActive).toHaveBeenCalledWith('company-1', 'stripe');
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'stripe' }));
  });

  it('uses the company\'s OWN chosen provider (e.g. "mollie") instead of the stripe default', async () => {
    const { service, documentsService, channelCredentials, providerRegistry } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 5000 } });
    channelCredentials.resolveActive.mockResolvedValue({ config: { apiKey: 'test_key' } });
    findPendingSessionForDocument.mockResolvedValue(null);
    resolveCompanyPaymentProviderId.mockResolvedValue('mollie');

    const mollieProvider = { id: 'mollie', createCheckoutSession: vi.fn(), parseWebhookEvent: vi.fn() };
    mollieProvider.createCheckoutSession.mockResolvedValue({
      providerSessionId: 'tr_1',
      checkoutUrl: 'https://mollie.com/x',
    });
    providerRegistry.resolve.mockImplementation((id: string) =>
      id === 'mollie' ? mollieProvider : undefined,
    );
    createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://mollie.com/x' });

    const result = await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(result).toEqual({ checkoutUrl: 'https://mollie.com/x' });
    expect(providerRegistry.resolve).toHaveBeenCalledWith('mollie');
    expect(channelCredentials.resolveActive).toHaveBeenCalledWith('company-1', 'mollie');
    expect(findPendingSessionForDocument).toHaveBeenCalledWith('company-1', 'inv-1', 'mollie');
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'mollie' }));
  });

  it('a NAMED 501 (never a 500) when the company selected a provider it never actually connected', async () => {
    const { service, documentsService, channelCredentials, providerRegistry } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 5000 } });
    resolveCompanyPaymentProviderId.mockResolvedValue('paypal');
    channelCredentials.resolveActive.mockResolvedValue(null); // "paypal" chosen but never connected
    providerRegistry.resolve.mockReturnValue({
      id: 'paypal',
      createCheckoutSession: vi.fn(),
      parseWebhookEvent: vi.fn(),
    });

    await expect(service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT)).rejects.toThrow(
      /paypal.*not connected/,
    );
  });
});

describe('PaymentSessionsService.createInvoiceCheckoutSession - issue #416, per-client restriction', () => {
  const INPUT = {
    successUrl: 'https://app.example.com/portal?payment=success',
    cancelUrl: 'https://app.example.com/portal?payment=cancelled',
  };

  it('refuses - a NAMED 409 - a client restricted away from the resolved provider, before any credential lookup', async () => {
    const { service, documentsService, channelCredentials, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR', client: 'client-restricted-1' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 12000 } });
    // The default provider ("stripe") - explicit here since Vitest's `clearAllMocks` resets call
    // history but not a previous test's own `mockResolvedValue`, and an earlier describe block in
    // this file leaves this mock resolving to a different provider.
    resolveCompanyPaymentProviderId.mockResolvedValue(null);
    isMethodAllowedForClient.mockResolvedValue(false);

    await expect(service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(isMethodAllowedForClient).toHaveBeenCalledWith('company-1', 'client-restricted-1', 'stripe');
    // The restriction is checked BEFORE connectivity - a restricted client never even causes a
    // credentials lookup, let alone a real provider call.
    expect(channelCredentials.resolveActive).not.toHaveBeenCalled();
    expect(provider.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('proceeds for a client whose restriction includes the resolved provider', async () => {
    const { service, documentsService, channelCredentials, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      displayNumber: 'INV-1',
      status: 'sent',
      data: { currency: 'EUR', client: 'client-allowed-1' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 12000 } });
    resolveCompanyPaymentProviderId.mockResolvedValue(null);
    channelCredentials.resolveActive.mockResolvedValue({ config: { secretKey: 'sk' } });
    findPendingSessionForDocument.mockResolvedValue(null);
    isMethodAllowedForClient.mockResolvedValue(true);
    provider.createCheckoutSession.mockResolvedValue({
      providerSessionId: 'cs_new',
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_new',
    });
    createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://checkout.stripe.com/pay/cs_new' });

    const result = await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(result).toEqual({ checkoutUrl: 'https://checkout.stripe.com/pay/cs_new' });
    expect(isMethodAllowedForClient).toHaveBeenCalledWith('company-1', 'client-allowed-1', 'stripe');
  });

  it('a document with no client reference checks with an undefined clientId - never skipped entirely', async () => {
    const { service, documentsService, channelCredentials, provider } = buildService();
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' }, // no "client" key at all
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 5000 } });
    resolveCompanyPaymentProviderId.mockResolvedValue(null);
    channelCredentials.resolveActive.mockResolvedValue({ config: { secretKey: 'sk' } });
    findPendingSessionForDocument.mockResolvedValue(null);
    provider.createCheckoutSession.mockResolvedValue({ providerSessionId: 'cs_1', checkoutUrl: 'https://x' });
    createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://x' });

    await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(isMethodAllowedForClient).toHaveBeenCalledWith('company-1', undefined, 'stripe');
  });
});

describe('PaymentSessionsService.handleWebhookEvent', () => {
  it('404s for an unregistered provider id, before ever resolving credentials', async () => {
    const { service, channelCredentials, providerRegistry } = buildService();
    providerRegistry.resolve.mockReturnValue(undefined);

    await expect(
      service.handleWebhookEvent('company-1', 'unknown-provider', 'body', { 'stripe-signature': 'sig' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(channelCredentials.resolveActive).not.toHaveBeenCalled();
  });

  it('refuses when this company has not connected the provider — never reaches signature parsing', async () => {
    const { service, channelCredentials, provider } = buildService();
    channelCredentials.resolveActive.mockResolvedValue(null);

    await expect(
      service.handleWebhookEvent('company-1', 'stripe', 'body', { 'stripe-signature': 'sig' }),
    ).rejects.toBeInstanceOf(PaymentWebhookVerificationError);
    expect(provider.parseWebhookEvent).not.toHaveBeenCalled();
  });

  it('propagates a signature verification failure verbatim, before any claim is attempted', async () => {
    const { service, channelCredentials, provider } = buildService();
    channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec' } });
    provider.parseWebhookEvent.mockImplementation(() => {
      throw new PaymentWebhookVerificationError('bad signature');
    });

    await expect(
      service.handleWebhookEvent('company-1', 'stripe', 'body', { 'stripe-signature': 'sig' }),
    ).rejects.toThrow('bad signature');
    expect(claimSessionForCompletion).not.toHaveBeenCalled();
  });

  it('marks a session FAILED for a "checkout.failed" event, and never calls record-payment', async () => {
    const { documentsService, result } = await deliverFailedCheckout('company-1', 'whsec', 'cs_1');

    expect(result).toEqual({ outcome: 'processed' });
    expect(markSessionFailed).toHaveBeenCalledWith('company-1', 'stripe', 'cs_1');
    expect(documentsService.runAction).not.toHaveBeenCalled();
  });

  it('answers "ignored" for any other event type — never an error, never a claim', async () => {
    const { service, channelCredentials, provider } = buildService();
    channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec' } });
    provider.parseWebhookEvent.mockReturnValue({ type: 'ignored', providerSessionId: 'cus_1' });

    const result = await service.handleWebhookEvent('company-1', 'stripe', 'body', {
      'stripe-signature': 'sig',
    });

    expect(result).toEqual({ outcome: 'ignored' });
    expect(claimSessionForCompletion).not.toHaveBeenCalled();
  });

  describe('a "checkout.completed" event', () => {
    function completedEvent(providerSessionId = 'cs_1') {
      return { type: 'checkout.completed' as const, providerSessionId };
    }

    it('THE REPLAY PROOF: a SECOND delivery of the SAME event finds the claim already lost and credits NOTHING', async () => {
      const { service, documentsService, channelCredentials, provider } = buildService();
      channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec' } });
      provider.parseWebhookEvent.mockReturnValue(completedEvent());
      // The claim's own atomic `WHERE status = 'PENDING'` — this is what actually models a replay:
      // the FIRST delivery already flipped the row to COMPLETED, so this second one matches zero rows.
      claimSessionForCompletion.mockResolvedValue(null);

      const result = await service.handleWebhookEvent('company-1', 'stripe', 'body', {
        'stripe-signature': 'sig',
      });

      expect(result).toEqual({ outcome: 'unknown_session' });
      expect(documentsService.runAction).not.toHaveBeenCalled();
      expect(attachSessionPayment).not.toHaveBeenCalled();
    });

    it('claims, records the payment through the REAL action, and attaches it — never writes DocumentPayment itself', async () => {
      const { service, documentsService, channelCredentials, provider } = buildService();
      channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec' } });
      provider.parseWebhookEvent.mockReturnValue(completedEvent());
      claimSessionForCompletion.mockResolvedValue({
        id: 'session-1',
        companyId: 'company-1',
        documentId: 'inv-1',
        providerId: 'stripe',
        providerSessionId: 'cs_1',
        amountMinor: 12000,
        currency: 'EUR',
      });
      documentsService.getDocument.mockResolvedValue({ id: 'inv-1', data: { currency: 'EUR' } });
      documentsService.runAction.mockResolvedValue({
        document: {},
        changed: true,
        message: 'ok',
        createdPaymentId: 'payment-new',
      });

      const result = await service.handleWebhookEvent('company-1', 'stripe', 'body', {
        'stripe-signature': 'sig',
      });

      expect(result).toEqual({ outcome: 'processed' });
      expect(documentsService.runAction).toHaveBeenCalledWith('company-1', 'invoice', 'record-payment', {
        documentId: 'inv-1',
        data: { currency: 'EUR' },
        params: expect.objectContaining({
          amount: 120, // 12000 minor EUR -> 120.00 major
          currency: 'EUR',
          // 'stripe' — payment-methods/stripe.descriptor.ts's own registered id (a strict 'select'
          // field; an unregistered value would 400 at the real action) — see
          // payment-sessions.service.ts's own comment at this exact call site.
          method: 'stripe',
          note: 'Paid via Stripe checkout (cs_1)',
        }),
      });
      expect(attachSessionPayment).toHaveBeenCalledWith('session-1', 'payment-new');
      expect(releaseSessionClaim).not.toHaveBeenCalled();
    });

    it('names the note and method after the REAL provider for a Mollie payment — not "Stripe"', async () => {
      const { service, documentsService, channelCredentials, provider } = buildService();
      channelCredentials.resolveActive.mockResolvedValue({ config: { apiKey: 'test_key' } });
      provider.parseWebhookEvent.mockReturnValue(completedEvent('tr_1'));
      claimSessionForCompletion.mockResolvedValue({
        id: 'session-1',
        companyId: 'company-1',
        documentId: 'inv-1',
        providerId: 'mollie',
        providerSessionId: 'tr_1',
        amountMinor: 12000,
        currency: 'EUR',
      });
      documentsService.getDocument.mockResolvedValue({ id: 'inv-1', data: { currency: 'EUR' } });
      documentsService.runAction.mockResolvedValue({
        document: {},
        changed: true,
        message: 'ok',
        createdPaymentId: 'payment-new',
      });

      const result = await service.handleWebhookEvent('company-1', 'mollie', 'body', {});

      expect(result).toEqual({ outcome: 'processed' });
      expect(documentsService.runAction).toHaveBeenCalledWith('company-1', 'invoice', 'record-payment', {
        documentId: 'inv-1',
        data: { currency: 'EUR' },
        params: expect.objectContaining({
          method: 'mollie',
          note: 'Paid via Mollie (tr_1)',
        }),
      });
    });

    it('names the note and method after the REAL provider for a PayPal payment — not "Stripe"', async () => {
      const { service, documentsService, channelCredentials, provider } = buildService();
      channelCredentials.resolveActive.mockResolvedValue({ config: { clientId: 'x', clientSecret: 'y' } });
      provider.parseWebhookEvent.mockReturnValue(completedEvent('CAPTURE-1'));
      claimSessionForCompletion.mockResolvedValue({
        id: 'session-1',
        companyId: 'company-1',
        documentId: 'inv-1',
        providerId: 'paypal',
        providerSessionId: 'CAPTURE-1',
        amountMinor: 12000,
        currency: 'EUR',
      });
      documentsService.getDocument.mockResolvedValue({ id: 'inv-1', data: { currency: 'EUR' } });
      documentsService.runAction.mockResolvedValue({
        document: {},
        changed: true,
        message: 'ok',
        createdPaymentId: 'payment-new',
      });

      const result = await service.handleWebhookEvent('company-1', 'paypal', 'body', {});

      expect(result).toEqual({ outcome: 'processed' });
      expect(documentsService.runAction).toHaveBeenCalledWith('company-1', 'invoice', 'record-payment', {
        documentId: 'inv-1',
        data: { currency: 'EUR' },
        params: expect.objectContaining({
          method: 'paypal',
          note: 'Paid via PayPal (CAPTURE-1)',
        }),
      });
    });

    it('releases the claim and RETHROWS when "record-payment" fails — recoverable, never silently lost', async () => {
      const { service, documentsService, channelCredentials, provider } = buildService();
      channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec' } });
      provider.parseWebhookEvent.mockReturnValue(completedEvent());
      claimSessionForCompletion.mockResolvedValue({
        id: 'session-1',
        companyId: 'company-1',
        documentId: 'inv-1',
        providerId: 'stripe',
        providerSessionId: 'cs_1',
        amountMinor: 12000,
        currency: 'EUR',
      });
      documentsService.getDocument.mockResolvedValue({ id: 'inv-1', data: { currency: 'EUR' } });
      documentsService.runAction.mockRejectedValue(new Error('country-policy refused this action'));

      await expect(
        service.handleWebhookEvent('company-1', 'stripe', 'body', { 'stripe-signature': 'sig' }),
      ).rejects.toThrow('country-policy refused this action');
      expect(releaseSessionClaim).toHaveBeenCalledWith('company-1', 'stripe', 'cs_1');
      expect(attachSessionPayment).not.toHaveBeenCalled();
    });

    it(
      'TWO INTERLEAVED webhook deliveries crediting the SAME invoice (two checkout sessions) each ' +
        'attach their OWN payment — the old before/after `getSettlement` diff could not tell them apart',
      async () => {
        const { service, documentsService, channelCredentials, provider } = buildService();
        channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec' } });
        provider.parseWebhookEvent.mockImplementation((rawBody: string) =>
          rawBody === 'body-A' ? completedEvent('cs_A') : completedEvent('cs_B'),
        );
        claimSessionForCompletion.mockImplementation(
          (_companyId: string, _providerId: string, providerSessionId: string) =>
            Promise.resolve({
              id: providerSessionId === 'cs_A' ? 'session-A' : 'session-B',
              companyId: 'company-1',
              documentId: 'inv-1',
              providerId: 'stripe',
              providerSessionId,
              amountMinor: providerSessionId === 'cs_A' ? 5000 : 7000,
              currency: 'EUR',
            }),
        );
        documentsService.getDocument.mockResolvedValue({ id: 'inv-1', data: { currency: 'EUR' } });

        // Same deferred-promise construction as bank-reconciliation.service.spec.ts's own interleaved
        // test: cs_A's own "record-payment" call resolves only AFTER cs_B's has already resolved and
        // attached ITS payment — the exact moment a before/after diff would see both new rows at once.
        let resolveAStarted!: () => void;
        const aStarted = new Promise<void>((resolve) => {
          resolveAStarted = resolve;
        });
        let resolveBDone!: (value: { changed: true; createdPaymentId: string }) => void;
        const bDone = new Promise<{ changed: true; createdPaymentId: string }>((resolve) => {
          resolveBDone = resolve;
        });

        documentsService.runAction.mockImplementation(
          async (_companyId: string, _typeId: string, _actionId: string, payload: unknown) => {
            const note = (payload as { params: { note: string } }).params.note;
            if (note.includes('cs_A')) {
              resolveAStarted();
              return bDone.then((bResult) => ({ ...bResult, createdPaymentId: 'pay-A' }));
            }
            await aStarted;
            const result = { changed: true as const, createdPaymentId: 'pay-B' };
            resolveBDone(result);
            return result;
          },
        );

        const [resultA, resultB] = await Promise.all([
          service.handleWebhookEvent('company-1', 'stripe', 'body-A', { 'stripe-signature': 'sig' }),
          service.handleWebhookEvent('company-1', 'stripe', 'body-B', { 'stripe-signature': 'sig' }),
        ]);

        expect(resultA).toEqual({ outcome: 'processed' });
        expect(resultB).toEqual({ outcome: 'processed' });
        expect(attachSessionPayment).toHaveBeenCalledWith('session-A', 'pay-A');
        expect(attachSessionPayment).toHaveBeenCalledWith('session-B', 'pay-B');
      },
    );
  });

  describe("cross-tenant scope (a company signing an event that names ANOTHER company's session)", () => {
    function completedEvent(providerSessionId = 'cs_1') {
      return { type: 'checkout.completed' as const, providerSessionId };
    }

    it("A's own secret on B's session id settles NOTHING — then B's legitimate event still settles B", async () => {
      const { service, documentsService, channelCredentials, provider } = buildService();
      // Company A's OWN webhook secret verifies the forged event — a company can sign anything it
      // likes with the secret Stripe gave it, so the signature check proves who sent it, never which
      // row it may touch. `cs_B` is not secret either: it sits in B's payer's own checkout URL.
      channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec_A' } });
      provider.parseWebhookEvent.mockReturnValue(completedEvent('cs_B'));
      // The atomic claim carries the URL's companyId, so A's claim matches no row for B's session.
      claimSessionForCompletion.mockResolvedValueOnce(null);

      const forged = await service.handleWebhookEvent('company-A', 'stripe', 'forged-body', {
        'stripe-signature': 'sig-A',
      });

      expect(forged).toEqual({ outcome: 'unknown_session' });
      expect(claimSessionForCompletion).toHaveBeenCalledWith('company-A', 'stripe', 'cs_B');
      expect(documentsService.runAction).not.toHaveBeenCalled();
      expect(attachSessionPayment).not.toHaveBeenCalled();

      // B's OWN delivery, signed with B's secret, is unaffected: it claims and credits B's session.
      channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec_B' } });
      claimSessionForCompletion.mockResolvedValueOnce(
        sessionClaim({
          id: 'session-B',
          companyId: 'company-B',
          documentId: 'inv-B',
          providerSessionId: 'cs_B',
        }),
      );
      documentsService.getDocument.mockResolvedValue({ id: 'inv-B', data: { currency: 'EUR' } });
      documentsService.runAction.mockResolvedValue({
        document: {},
        changed: true,
        message: 'ok',
        createdPaymentId: 'payment-B',
      });

      const legitimate = await service.handleWebhookEvent('company-B', 'stripe', 'legit-body', {
        'stripe-signature': 'sig-B',
      });

      expect(legitimate).toEqual({ outcome: 'processed' });
      expect(claimSessionForCompletion).toHaveBeenLastCalledWith('company-B', 'stripe', 'cs_B');
      expect(documentsService.runAction).toHaveBeenCalledWith(
        'company-B',
        'invoice',
        'record-payment',
        expect.objectContaining({ documentId: 'inv-B' }),
      );
      expect(attachSessionPayment).toHaveBeenCalledWith('session-B', 'payment-B');
    });

    it("A's forged checkout.failed cannot knock B's PENDING session to FAILED", async () => {
      const { documentsService, result } = await deliverFailedCheckout('company-A', 'whsec_A', 'cs_B');

      expect(result).toEqual({ outcome: 'processed' });
      // Scoped to A: `payment-sessions.persistence.spec.ts` proves that updateMany's WHERE cannot match
      // B's row (count 0), so B's session stays PENDING and its real `completed` event still claims it.
      expect(markSessionFailed).toHaveBeenCalledWith('company-A', 'stripe', 'cs_B');
      expect(documentsService.runAction).not.toHaveBeenCalled();
    });

    it('defence in depth: a claimed row whose companyId does not match the verified company is never credited', async () => {
      const { service, documentsService, channelCredentials, provider } = buildService();
      channelCredentials.resolveActive.mockResolvedValue({ config: { webhookSecret: 'whsec_A' } });
      provider.parseWebhookEvent.mockReturnValue(completedEvent('cs_B'));
      // Should be impossible now that companyId is in the claim's WHERE — simulated here so the guard
      // itself is proven, not just assumed.
      claimSessionForCompletion.mockResolvedValueOnce(
        sessionClaim({
          id: 'session-B',
          companyId: 'company-B',
          documentId: 'inv-B',
          providerSessionId: 'cs_B',
        }),
      );

      const result = await service.handleWebhookEvent('company-A', 'stripe', 'forged-body', {
        'stripe-signature': 'sig-A',
      });

      expect(result).toEqual({ outcome: 'unknown_session' });
      expect(documentsService.getDocument).not.toHaveBeenCalled();
      expect(documentsService.runAction).not.toHaveBeenCalled();
      expect(attachSessionPayment).not.toHaveBeenCalled();
      // The claim had already moved B's row to COMPLETED; the guard must release it back to PENDING
      // with B's own scope, or B's real event would never find a PENDING session again.
      expect(releaseSessionClaim).toHaveBeenCalledWith('company-B', 'stripe', 'cs_B');
    });
  });
});

describe('PaymentSessionsService - which provider is used', () => {
  const INPUT = {
    successUrl: 'https://app.example.com/portal?payment=success',
    cancelUrl: 'https://app.example.com/portal?payment=cancelled',
  };

  function setUp(chosen: string | null, connected: string[]) {
    const built = buildService();
    resolveCompanyPaymentProviderId.mockResolvedValue(chosen);
    built.channelCredentials.listActiveProviderIds.mockResolvedValue(connected);
    return built;
  }

  it.each([
    ['Mollie alone', null, ['mollie'], 'mollie'],
    ['PayPal alone', null, ['paypal'], 'paypal'],
    ['Stripe and Mollie, no choice', null, ['mollie', 'stripe'], 'stripe'],
    ['Mollie and PayPal, no choice', null, ['mollie', 'paypal'], null],
    ['nothing connected', null, [], null],
    ['only a channel that is not a payment provider', null, ['superpdp'], null],
    ['a choice among several', 'paypal', ['stripe', 'paypal'], 'paypal'],
    ['a chosen provider since disconnected', 'mollie', ['stripe'], null],
  ])('%s', async (_name, chosen, connected, expected) => {
    const { service } = setUp(chosen, connected);

    await expect(service.resolveProviderInUse('company-1')).resolves.toBe(expected);
    await expect(service.isOnlinePaymentAvailable('company-1', 'client-1')).resolves.toBe(expected !== null);
  });

  it('is unavailable to a client restricted away from the provider in use', async () => {
    const { service } = setUp(null, ['mollie']);
    isMethodAllowedForClient.mockResolvedValue(false);

    await expect(service.isOnlinePaymentAvailable('company-1', 'client-1')).resolves.toBe(false);
    expect(isMethodAllowedForClient).toHaveBeenCalledWith('company-1', 'client-1', 'mollie');
  });

  it.each(['mollie', 'paypal'])('opens a %s checkout when it is the only one connected', async (id) => {
    const { service, documentsService, channelCredentials, provider, providerRegistry } = setUp(null, [id]);
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 5000 } });
    channelCredentials.resolveActive.mockResolvedValue({ config: {} });
    findPendingSessionForDocument.mockResolvedValue(null);
    provider.createCheckoutSession.mockResolvedValue({ providerSessionId: 's', checkoutUrl: 'https://x' });
    createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://x' });

    await service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT);

    expect(providerRegistry.resolve).toHaveBeenCalledWith(id);
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({ providerId: id }));
  });

  it('refuses with a 501, without guessing, between Mollie and PayPal', async () => {
    const { service, documentsService, provider } = setUp(null, ['mollie', 'paypal']);
    documentsService.getDocument.mockResolvedValue({
      id: 'inv-1',
      status: 'sent',
      data: { currency: 'EUR' },
    });
    documentsService.getSettlement.mockResolvedValue({ settlement: { outstandingMinor: 5000 } });

    await expect(service.createInvoiceCheckoutSession('company-1', 'inv-1', INPUT)).rejects.toBeInstanceOf(
      NotImplementedException,
    );
    expect(provider.createCheckoutSession).not.toHaveBeenCalled();
  });
});
