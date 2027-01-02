/**
 * The Billit adapter's wire shapes, checked against Billit's published documentation with a stubbed
 * client: no sandbox credential is available in CI, so the gated live spec is the only place a real
 * round-trip may be claimed.
 */
import { describe, expect, it, vi } from 'vitest';

import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';
import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { DeclaredInvoice, DeclaredPayment } from '../declaration-provider';
import { BillitApiError } from '../../transports/billit/billit-client';
import { billitIdempotencyKey } from '../../transports/billit/billit-idempotency';
import { buildBillitEReportingAdapter } from './billit-ereporting-adapter';

const credentials = { baseUrl: 'https://api.sandbox.billit.be/v1', apiKey: 'key', partyId: '42' };

function channelCredentials(resolved: unknown): ChannelCredentialsService {
  return { resolveActive: vi.fn().mockResolvedValue(resolved) } as unknown as ChannelCredentialsService;
}

function invoice(overrides: Partial<DeclaredInvoice> = {}): DeclaredInvoice {
  return {
    documentId: 'doc-1',
    typeId: 'invoice',
    number: 'INV-2026-0001',
    issueDate: '2027-10-01',
    currency: 'EUR',
    seller: {
      name: 'Seller',
      countryCode: 'FR',
      vatNumber: undefined,
      legalId: undefined,
      address: '1 rue',
      city: 'Paris',
      postalCode: '75001',
    },
    buyer: {
      name: 'Buyer',
      countryCode: 'FR',
      vatNumber: undefined,
      legalId: undefined,
      address: '2 rue',
      city: 'Lyon',
      postalCode: '69001',
    },
    lines: [
      {
        description: 'Service',
        quantity: 2,
        unitPrice: 50,
        vatRatePercent: 20,
        netAmount: 100,
        vatAmount: 20,
        grossAmount: 120,
      },
    ],
    lineNatures: ['service'],
    netTotal: 100,
    vatTotal: 20,
    grossTotal: 120,
    ...overrides,
  };
}

function payment(): DeclaredPayment {
  return {
    documentId: 'doc-1',
    paymentId: 'pay-1',
    paidAt: '2027-10-05',
    currency: 'EUR',
    amount: 60,
    invoice: invoice(),
    subtotals: [{ vatRatePercent: 20, taxableAmount: 50, vatAmount: 10 }],
  };
}

function adapter(client: Record<string, unknown>, resolved: unknown = { config: credentials }) {
  return buildBillitEReportingAdapter({
    channelCredentials: channelCredentials(resolved),
    buildClient: () => client as never,
  });
}

describe('buildBillitEReportingAdapter', () => {
  it('posts a B2C income order and journals the order id as a platform reference', async () => {
    const postOrder = vi.fn().mockResolvedValue(2683999);

    const findOrdersByNumber = vi.fn().mockResolvedValue([]);
    const result = await adapter({ findOrdersByNumber, postOrder }).declareTransaction(
      'company-1',
      invoice(),
    );

    const key = billitIdempotencyKey('order', 'doc-1');
    expect(postOrder.mock.calls[0][1]).toBe(key);
    expect(postOrder.mock.calls[0][0]).toEqual({
      OrderType: 'Invoice',
      OrderDirection: 'Income',
      OrderNumber: 'INV-2026-0001',
      OrderDate: '2027-10-01',
      Currency: 'EUR',
      Customer: {
        PartyType: 'Customer',
        Name: 'Buyer',
        VATLiable: false,
        Addresses: [
          {
            AddressType: 'InvoiceAddress',
            Name: 'Buyer',
            CountryCode: 'FR',
            Street: '2 rue',
            Zipcode: '69001',
            City: 'Lyon',
          },
        ],
      },
      OrderLines: [{ Quantity: 2, UnitPriceExcl: 50, Description: 'Service', VATPercentage: 20 }],
    });
    expect(result).toMatchObject({
      statusCode: 'SUBMITTED',
      authorityId: '2683999',
      referenceKind: 'platform',
    });
  });

  it('refuses to journal a declaration Billit answered without an order id', async () => {
    await expect(
      adapter({
        findOrdersByNumber: vi.fn().mockResolvedValue([]),
        postOrder: vi.fn().mockResolvedValue({}),
      }).declareTransaction('company-1', invoice()),
    ).rejects.toThrow(/without returning an order id/);
  });

  it('refuses a line with no resolvable VAT rate', async () => {
    const bad = invoice({ lines: [{ ...invoice().lines[0], vatRatePercent: null }] });
    await expect(adapter({ postOrder: vi.fn() }).declareTransaction('company-1', bad)).rejects.toThrow(
      /no resolvable VAT rate/,
    );
  });

  it('blocks a credit note instead of guessing an order shape', async () => {
    const credit = invoice({ correctedInvoice: { number: 'INV-0', issueDate: '2027-09-01' } });
    const billit = adapter({ postOrder: vi.fn() });
    await expect(billit.declareTransaction('company-1', credit)).rejects.toBeInstanceOf(
      ChannelNotConnectedError,
    );
  });

  it('resolves the order by number then posts the payment on it', async () => {
    const orders = [{ OrderID: 2683999, OrderNumber: 'INV-2026-0001' }];
    const findOrdersByNumber = vi.fn().mockResolvedValue(orders);
    const postOrderPayment = vi.fn().mockResolvedValue('');

    const billit = adapter({ findOrdersByNumber, postOrderPayment });
    const result = await billit.declarePayment('company-1', payment());

    expect(findOrdersByNumber).toHaveBeenCalledWith('INV-2026-0001');
    expect(postOrderPayment).toHaveBeenCalledWith(
      '2683999',
      { Amount: 60, Date: '2027-10-05' },
      billitIdempotencyKey('payment', 'pay-1'),
    );
    expect(result).toMatchObject({
      statusCode: 'SUBMITTED',
      authorityId: '2683999/pay-1',
      referenceKind: 'platform',
    });
  });

  it('fails a payment whose invoice Billit does not hold', async () => {
    const client = { findOrdersByNumber: vi.fn().mockResolvedValue([]), postOrderPayment: vi.fn() };
    const billit = adapter(client);
    await expect(billit.declarePayment('company-1', payment())).rejects.toThrow(/holds no order numbered/);
    expect(client.postOrderPayment).not.toHaveBeenCalled();
  });

  const held = [{ OrderID: 2683999, OrderNumber: 'INV-2026-0001', OrderDirection: 'Income' }];
  const conflict = () => vi.fn().mockRejectedValue(new BillitApiError('Billit answered HTTP 409', 409));

  it('adopts the order on the attempt after a lost response, without posting again', async () => {
    const findOrdersByNumber = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(held);
    const postOrder = vi.fn().mockRejectedValue(new Error('socket hang up'));
    const billit = adapter({ findOrdersByNumber, postOrder });

    await expect(billit.declareTransaction('company-1', invoice())).rejects.toThrow('socket hang up');
    await expect(billit.declareTransaction('company-1', invoice())).resolves.toMatchObject({
      authorityId: '2683999',
    });
    expect(postOrder).toHaveBeenCalledTimes(1);
  });

  it('ignores a supplier order sharing the number', async () => {
    const findOrdersByNumber = vi
      .fn()
      .mockResolvedValue([{ OrderID: 1, OrderNumber: 'INV-2026-0001', OrderDirection: 'Cost' }]);
    const postOrder = vi.fn().mockResolvedValue(2);

    await expect(
      adapter({ findOrdersByNumber, postOrder }).declareTransaction('company-1', invoice()),
    ).resolves.toMatchObject({ authorityId: '2' });
  });

  it('looks the order up after a 409 and adopts it', async () => {
    const findOrdersByNumber = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(held);

    await expect(
      adapter({ findOrdersByNumber, postOrder: conflict() }).declareTransaction('company-1', invoice()),
    ).resolves.toMatchObject({ authorityId: '2683999' });
  });

  it('ends "to verify", unretried, on a 409 with no order listed', async () => {
    const billit = adapter({ findOrdersByNumber: vi.fn().mockResolvedValue([]), postOrder: conflict() });

    await expect(billit.declareTransaction('company-1', invoice())).rejects.toMatchObject({
      name: 'UnrecoverableError',
      message: expect.stringContaining('To verify'),
    });
  });

  it('sends nothing when two orders carry the number', async () => {
    const postOrder = vi.fn();
    const findOrdersByNumber = vi.fn().mockResolvedValue([...held, ...held]);

    await expect(
      adapter({ findOrdersByNumber, postOrder }).declareTransaction('company-1', invoice()),
    ).rejects.toMatchObject({ name: 'UnrecoverableError' });
    expect(postOrder).not.toHaveBeenCalled();
  });

  it('ends "to verify", unretried, on a payment answered 409', async () => {
    const billit = adapter({
      findOrdersByNumber: vi.fn().mockResolvedValue(held),
      postOrderPayment: conflict(),
    });

    await expect(billit.declarePayment('company-1', payment())).rejects.toMatchObject({
      name: 'UnrecoverableError',
      message: expect.stringContaining('To verify'),
    });
  });

  it.each([
    ['the connection is cut', new TypeError('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } })],
    ['Billit answers 5xx', new BillitApiError('Billit answered HTTP 502', 502)],
    ['the answer cannot be read', new TypeError('terminated')],
  ])('ends a payment "to verify", unretried, when %s', async (_, failure) => {
    const billit = adapter({
      findOrdersByNumber: vi.fn().mockResolvedValue(held),
      postOrderPayment: vi.fn().mockRejectedValue(failure),
    });

    await expect(billit.declarePayment('company-1', payment())).rejects.toMatchObject({
      name: 'UnrecoverableError',
      message: expect.stringContaining('To verify'),
    });
  });

  it.each([
    ['a refusal', new BillitApiError('Billit answered HTTP 400: bad', 400)],
    ['a request that never left', new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })],
  ])('leaves a payment retried after %s', async (_, failure) => {
    const billit = adapter({
      findOrdersByNumber: vi.fn().mockResolvedValue(held),
      postOrderPayment: vi.fn().mockRejectedValue(failure),
    });

    await expect(billit.declarePayment('company-1', payment())).rejects.toBe(failure);
  });

  it('is blocked, never in demo mode, when Billit is not connected', async () => {
    const client = { postOrder: vi.fn() };
    const absent = adapter(client, null);
    const incomplete = adapter(client, { config: { baseUrl: 'x' } });
    await expect(absent.declareTransaction('company-1', invoice())).rejects.toBeInstanceOf(
      ChannelNotConnectedError,
    );
    await expect(incomplete.declarePayment('company-1', payment())).rejects.toBeInstanceOf(
      ChannelNotConnectedError,
    );
    expect(client.postOrder).not.toHaveBeenCalled();
  });
});
