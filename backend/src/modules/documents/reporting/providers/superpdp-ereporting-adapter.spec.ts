/**
 * The SuperPDP adapter's wire shapes, checked against the published OpenAPI (read 2026-11-07) with a
 * stubbed client: no live sandbox credential is available in this environment, so the gated live
 * spec is the only place a real round-trip may be claimed.
 */
import { describe, expect, it, vi } from 'vitest';

import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';
import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { DeclaredInvoice, DeclaredPayment } from '../declaration-provider';
import { buildSuperPdpEReportingAdapter } from './superpdp-ereporting-adapter';

const credentials = {
  baseUrl: 'https://api.superpdp.tech',
  clientId: 'client',
  clientSecret: 'secret',
};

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
      vatNumber: 'FR123',
      legalId: '123',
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
      city: 'Paris',
      postalCode: '75002',
    },
    lines: [
      {
        description: 'Service',
        quantity: 1,
        unitPrice: 100,
        vatRatePercent: 20,
        netAmount: 100,
        vatAmount: 20,
        grossAmount: 120,
      },
      {
        description: 'Service 2',
        quantity: 1,
        unitPrice: 100,
        vatRatePercent: 20,
        netAmount: 100,
        vatAmount: 20,
        grossAmount: 120,
      },
    ],
    lineNatures: ['service', 'service'],
    netTotal: 200,
    vatTotal: 40,
    grossTotal: 240,
    ...overrides,
  };
}

function line(vatRatePercent: number, netAmount: number) {
  return {
    ...invoice().lines[0],
    vatRatePercent,
    netAmount,
    vatAmount: (netAmount * vatRatePercent) / 100,
    grossAmount: netAmount * (1 + vatRatePercent / 100),
  };
}

function adapter(client: Record<string, unknown>) {
  return buildSuperPdpEReportingAdapter({
    channelCredentials: channelCredentials({ config: credentials }),
    // Nothing on the platform yet, unless a test says otherwise.
    buildClient: () =>
      ({
        findByExternalIds: vi.fn().mockResolvedValue(new Map()),
        listInvoiceEvents: vi.fn().mockResolvedValue([]),
        ...client,
      }) as never,
  });
}

describe('SuperPDP e-reporting adapter  -  B2C transaction', () => {
  it('sends the published b2c_transaction shape for a service invoice', async () => {
    const createB2cTransactions = vi
      .fn()
      .mockResolvedValue([{ id: 42, date: '2027-10-01', currency: 'EUR', category_code: 'TPS1' }]);
    const result = await adapter({ createB2cTransactions }).declareTransaction('company-1', invoice());

    expect(createB2cTransactions).toHaveBeenCalledWith([
      {
        external_id: 'doc-1-TPS1',
        date: '2027-10-01',
        currency: 'EUR',
        role_code: 'SE',
        category_code: 'TPS1',
        tax_exclusive_amount: '200.00',
        tax_total: '40.00',
        tax_subtotals: [{ tax_percent: '20.00', taxable_amount: '200.00', tax_total: '40.00' }],
      },
    ]);
    expect(result.authorityId).toBe('42');
    expect(result.referenceKind).toBe('platform');
    expect(result.statusCode).toBe('SUBMITTED');
    expect(result.statusText).toContain("platform's own record");
    expect(result.observedAt).toBeInstanceOf(Date);
  });

  it('groups subtotals by VAT rate and uses TLB1 for a goods-only invoice', async () => {
    const createB2cTransactions = vi.fn().mockResolvedValue([{ id: 7 }]);
    await adapter({ createB2cTransactions }).declareTransaction(
      'company-1',
      invoice({
        lineNatures: ['goods'],
        lines: [
          {
            description: 'Goods',
            quantity: 1,
            unitPrice: 100,
            vatRatePercent: 20,
            netAmount: 100,
            vatAmount: 20,
            grossAmount: 120,
          },
          {
            description: 'Goods 2',
            quantity: 1,
            unitPrice: 50,
            vatRatePercent: 5.5,
            netAmount: 50,
            vatAmount: 2.75,
            grossAmount: 52.75,
          },
        ],
        netTotal: 150,
        vatTotal: 22.75,
        grossTotal: 172.75,
      }),
    );

    const payload = (createB2cTransactions.mock.calls[0][0] as Record<string, unknown>[])[0];
    expect(payload.category_code).toBe('TLB1');
    expect(payload.tax_subtotals).toEqual([
      { tax_percent: '5.50', taxable_amount: '50.00', tax_total: '2.75' },
      { tax_percent: '20.00', taxable_amount: '100.00', tax_total: '20.00' },
    ]);
  });

  const mixedLines = [
    { ...invoice().lines[0], description: 'Goods', vatRatePercent: 5.5, vatAmount: 5.5, grossAmount: 105.5 },
    { ...invoice().lines[1], description: 'Service' },
  ];
  const mixed = invoice({
    lines: mixedLines,
    lineNatures: ['goods', 'service'],
    netTotal: 200,
    vatTotal: 25.5,
    grossTotal: 225.5,
  });

  it('declares a mixed invoice twice in one request, TLB1 for goods and TPS1 for services', async () => {
    const createB2cTransactions = vi.fn().mockResolvedValue([{ id: 8 }, { id: 9 }]);
    const result = await adapter({ createB2cTransactions }).declareTransaction('company-1', mixed);

    const common = { date: '2027-10-01', currency: 'EUR', role_code: 'SE' };
    expect(createB2cTransactions).toHaveBeenCalledTimes(1);
    expect(createB2cTransactions).toHaveBeenCalledWith([
      {
        ...common,
        external_id: 'doc-1-TLB1',
        category_code: 'TLB1',
        tax_exclusive_amount: '100.00',
        tax_total: '5.50',
        tax_subtotals: [{ tax_percent: '5.50', taxable_amount: '100.00', tax_total: '5.50' }],
      },
      {
        ...common,
        external_id: 'doc-1-TPS1',
        category_code: 'TPS1',
        tax_exclusive_amount: '100.00',
        tax_total: '20.00',
        tax_subtotals: [{ tax_percent: '20.00', taxable_amount: '100.00', tax_total: '20.00' }],
      },
    ]);
    expect(result.authorityId).toBe('8, 9');
    expect(result.statusText).toContain('transactions 8, 9');
    expect(result.rawPayload).toEqual([{ id: 8 }, { id: 9 }]);
  });

  it('sums several lines of each category sharing one rate', async () => {
    const createB2cTransactions = vi.fn().mockResolvedValue([{ id: 8 }, { id: 9 }]);
    await adapter({ createB2cTransactions }).declareTransaction(
      'company-1',
      invoice({
        lines: [line(20, 100), line(20, 40), line(20, 50), line(20, 60)],
        lineNatures: ['goods', 'service', 'goods', 'service'],
      }),
    );

    expect(createB2cTransactions.mock.calls[0][0]).toMatchObject([
      {
        category_code: 'TLB1',
        tax_subtotals: [{ tax_percent: '20.00', taxable_amount: '150.00', tax_total: '30.00' }],
      },
      {
        category_code: 'TPS1',
        tax_subtotals: [{ tax_percent: '20.00', taxable_amount: '100.00', tax_total: '20.00' }],
      },
    ]);
  });

  it('sends no declaration for a category that amounts to zero', async () => {
    const createB2cTransactions = vi.fn().mockResolvedValue([{ id: 8 }]);
    const result = await adapter({ createB2cTransactions }).declareTransaction(
      'company-1',
      invoice({ lines: [line(20, 100), line(20, 0)], lineNatures: ['goods', 'service'] }),
    );

    expect(createB2cTransactions.mock.calls[0][0]).toMatchObject([
      { category_code: 'TLB1', tax_exclusive_amount: '100.00' },
    ]);
    expect(createB2cTransactions.mock.calls[0][0]).toHaveLength(1);
    expect(result.authorityId).toBe('8');
  });

  it('refuses a mixed declaration for which only one record id came back', async () => {
    const createB2cTransactions = vi.fn().mockResolvedValue([{ id: 8 }]);
    await expect(adapter({ createB2cTransactions }).declareTransaction('company-1', mixed)).rejects.toThrow(
      /expected 2, received 1: 8/,
    );
  });

  it('refuses a line with no article rather than guessing its category', async () => {
    const createB2cTransactions = vi.fn();
    await expect(
      adapter({ createB2cTransactions }).declareTransaction('company-1', invoice({ lineNatures: undefined })),
    ).rejects.toThrow(/cannot be classified as goods/);
    expect(createB2cTransactions).not.toHaveBeenCalled();
  });

  it('refuses an accepted declaration with no record id', async () => {
    await expect(
      adapter({ createB2cTransactions: vi.fn().mockResolvedValue([{}]) }).declareTransaction(
        'company-1',
        invoice(),
      ),
    ).rejects.toThrow(/expected 1, received 0: none/);
  });
});

describe('SuperPDP e-reporting adapter  -  B2C payment', () => {
  it('sends the published b2c_payment shape with one subtotal per VAT rate', async () => {
    const createB2cPayments = vi.fn().mockResolvedValue([{ id: 99 }]);
    const payment: DeclaredPayment = {
      documentId: 'doc-1',
      paymentId: 'pay-1',
      paidAt: '2027-10-05',
      currency: 'EUR',
      amount: 120,
      invoice: invoice(),
      subtotals: [{ vatRatePercent: 20, taxableAmount: 100, vatAmount: 20 }],
    };

    const result = await adapter({ createB2cPayments }).declarePayment('company-1', payment);

    expect(createB2cPayments).toHaveBeenCalledWith([
      {
        external_id: 'pay-1',
        date: '2027-10-05',
        subtotals: [{ tax_percent: '20.00', amount: '120.00', currency_code: 'EUR' }],
      },
    ]);
    expect(result.authorityId).toBe('99');
    expect(result.referenceKind).toBe('platform');
  });
});

describe('SuperPDP e-reporting adapter  -  B2C payment of a mixed invoice', () => {
  // Gross: 120 goods and 360 services at 20%, 110 goods at 10%.
  const mixed = invoice({
    lines: [line(20, 100), line(20, 300), line(10, 100)],
    lineNatures: ['goods', 'service', 'goods'],
  });

  const services = (amount: string, rate = '20.00') => ({
    tax_percent: rate,
    amount,
    currency_code: 'EUR',
  });

  async function declared(subtotals: DeclaredPayment['subtotals'], paid = mixed) {
    const createB2cPayments = vi.fn().mockResolvedValue([{ id: 100 }]);
    await adapter({ createB2cPayments }).declarePayment('company-1', {
      documentId: 'doc-1',
      paymentId: 'pay-1',
      paidAt: '2027-10-05',
      currency: 'EUR',
      amount: 0,
      invoice: paid,
      subtotals,
    });
    return createB2cPayments.mock.calls[0][0][0].subtotals;
  }

  it('declares only the services part of a full payment, as TPS1', async () => {
    await expect(
      declared([
        { vatRatePercent: 10, taxableAmount: 100, vatAmount: 10 },
        { vatRatePercent: 20, taxableAmount: 400, vatAmount: 80 },
      ]),
    ).resolves.toEqual([services('360.00')]);
  });

  it('prorates a partial payment by the services share of each rate', async () => {
    await expect(
      declared([
        { vatRatePercent: 10, taxableAmount: 50, vatAmount: 5 },
        { vatRatePercent: 20, taxableAmount: 200, vatAmount: 40 },
      ]),
    ).resolves.toEqual([services('180.00')]);
  });

  it('prorates services at two rates, rounding each to the cent', async () => {
    // Services are 60 of the 180 gross at 20% and 33 of the 143 gross at 10%.
    const twoRates = invoice({
      lines: [line(20, 100), line(20, 50), line(10, 100), line(10, 30)],
      lineNatures: ['goods', 'service', 'goods', 'service'],
    });

    await expect(
      declared(
        [
          { vatRatePercent: 10, taxableAmount: 90.91, vatAmount: 9.09 },
          { vatRatePercent: 20, taxableAmount: 83.33, vatAmount: 16.67 },
        ],
        twoRates,
      ),
    ).resolves.toEqual([services('23.08', '10.00'), services('33.33')]);
  });
});

describe('SuperPDP e-reporting adapter  -  domestic B2B payment status', () => {
  function b2bPayment(overrides: Partial<DeclaredPayment> = {}): DeclaredPayment {
    return {
      documentId: 'doc-1',
      paymentId: 'pay-1',
      paidAt: '2027-10-05',
      currency: 'EUR',
      amount: 66,
      invoice: invoice(),
      subtotals: [
        { vatRatePercent: 20, taxableAmount: 50, vatAmount: 10 },
        { vatRatePercent: 10, taxableAmount: 5, vatAmount: 0.5 },
      ],
      lifecycleStatus: 'fr:212',
      deposit: { transportId: 'pdp', reference: '4242' },
      ...overrides,
    };
  }

  it('attaches the status to the deposited invoice, never through the B2C payment route', async () => {
    const event = { id: 777, invoice_id: 4242, status_code: 'fr:212' };
    const pushLifecycleStatus = vi.fn().mockResolvedValue(event);
    const createB2cPayments = vi.fn();

    const result = await adapter({ pushLifecycleStatus, createB2cPayments }).declarePayment(
      'company-1',
      b2bPayment(),
    );

    expect(createB2cPayments).not.toHaveBeenCalled();
    expect(pushLifecycleStatus).toHaveBeenCalledWith(4242, 'fr:212', undefined, [
      { type_code: 'MEN', amount: '60.00', currency_code: 'EUR', value_percent: '20.00', date: '2027-10-05' },
      { type_code: 'MEN', amount: '5.50', currency_code: 'EUR', value_percent: '10.00', date: '2027-10-05' },
    ]);
    expect(result.authorityId).toBe('777');
    expect(result.referenceKind).toBe('platform');
    expect(result.statusText).toMatch(/payment status 777/);
  });

  it('blocks an invoice that was not delivered through the platform', async () => {
    const pushLifecycleStatus = vi.fn();
    for (const deposit of [
      { transportId: null, reference: null },
      { transportId: 'email', reference: null },
      { transportId: 'ksef', reference: '12' },
    ]) {
      await expect(
        adapter({ pushLifecycleStatus }).declarePayment('company-1', b2bPayment({ deposit })),
      ).rejects.toBeInstanceOf(ChannelNotConnectedError);
    }
    await expect(
      adapter({ pushLifecycleStatus }).declarePayment('company-1', b2bPayment({ deposit: undefined })),
    ).rejects.toBeInstanceOf(ChannelNotConnectedError);
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
  });

  it('refuses a platform reference that is not an invoice id', async () => {
    const pushLifecycleStatus = vi.fn();
    await expect(
      adapter({ pushLifecycleStatus }).declarePayment(
        'company-1',
        b2bPayment({ deposit: { transportId: 'pdp', reference: 'abc' } }),
      ),
    ).rejects.toThrow(/not a platform invoice id/);
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
  });

  it('refuses a status code that is not a payment status', async () => {
    const pushLifecycleStatus = vi.fn();
    await expect(
      adapter({ pushLifecycleStatus }).declarePayment('company-1', b2bPayment({ lifecycleStatus: 'fr:210' })),
    ).rejects.toThrow(/not a payment status/);
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
  });

  it('propagates a platform error so the job retries, then journals report:failed', async () => {
    const pushLifecycleStatus = vi.fn().mockRejectedValue(new Error('SuperPDP 500'));
    const declared = adapter({ pushLifecycleStatus }).declarePayment('company-1', b2bPayment());
    await expect(declared).rejects.toThrow('SuperPDP 500');
  });

  it('refuses an accepted status with no event id', async () => {
    const pushLifecycleStatus = vi.fn().mockResolvedValue({});
    const declared = adapter({ pushLifecycleStatus }).declarePayment('company-1', b2bPayment());
    await expect(declared).rejects.toThrow(/without returning an event id/);
  });
});

describe('SuperPDP e-reporting adapter  -  international B2B invoice (flow 10.1)', () => {
  const zeroRatedLine = (vatCategory: string | undefined, exemptionReason?: string) => ({
    description: 'Service',
    quantity: 1,
    unitPrice: 100,
    vatRatePercent: 0,
    netAmount: 100,
    vatAmount: 0,
    grossAmount: 100,
    ...(vatCategory ? { vatCategory } : {}),
    ...(exemptionReason ? { exemptionReason } : {}),
  });
  const international = (overrides: Partial<DeclaredInvoice> = {}) =>
    invoice({
      flow: '10.1',
      buyer: { ...invoice().buyer, countryCode: 'DE', vatNumber: 'DE999' },
      lines: [zeroRatedLine('AE', 'Reverse charge')],
      lineNatures: ['service'],
      netTotal: 100,
      vatTotal: 0,
      grossTotal: 100,
      ...overrides,
    });

  it('sends the published b2bint_invoice shape, never through the B2C transaction route', async () => {
    const createB2bIntInvoices = vi.fn().mockResolvedValue([{ id: 51 }]);
    const createB2cTransactions = vi.fn();

    const result = await adapter({ createB2bIntInvoices, createB2cTransactions }).declareTransaction(
      'company-1',
      international(),
    );

    expect(createB2cTransactions).not.toHaveBeenCalled();
    expect(createB2bIntInvoices).toHaveBeenCalledWith([
      {
        external_id: 'doc-1',
        direction: 'out',
        number: 'INV-2026-0001',
        issue_date: '2027-10-01',
        type_code: '380',
        tax_due_date_type_code: '3',
        currency_code: 'EUR',
        notes: [],
        business_process: { id: 'S1', type_id: 'urn.cpro.gouv.fr:1p0:ereporting' },
        seller: { country: 'FR', tax_registration_id: 'FR123' },
        buyer: { country: 'DE', tax_registration_id: 'DE999' },
        total: { currency_code: 'EUR', tax_exclusive_amount: '100.00', tax_amount: '0.00' },
        tax_subtotals: [
          {
            taxable_amount: '100.00',
            tax_amount: '0.00',
            tax_category: { code: 'AE', percent: '0.00', exemption_reason: 'Reverse charge' },
          },
        ],
      },
    ]);
    expect(result.authorityId).toBe('51');
    expect(result.referenceKind).toBe('platform');
    expect(result.statusText).toMatch(/international invoice 51/);
  });

  it('keeps an intra-EU supply and an export apart by their resolved categories', async () => {
    const createB2bIntInvoices = vi.fn().mockResolvedValue([{ id: 52 }]);
    await adapter({ createB2bIntInvoices }).declareTransaction(
      'company-1',
      international({
        lines: [zeroRatedLine('K'), zeroRatedLine('G'), zeroRatedLine('K')],
        lineNatures: ['goods', 'goods', 'goods'],
        netTotal: 300,
        grossTotal: 300,
      }),
    );
    const payload = createB2bIntInvoices.mock.calls[0][0][0];
    expect(payload.business_process.id).toBe('B1');
    expect(payload.tax_subtotals).toEqual([
      { taxable_amount: '200.00', tax_amount: '0.00', tax_category: { code: 'K', percent: '0.00' } },
      { taxable_amount: '100.00', tax_amount: '0.00', tax_category: { code: 'G', percent: '0.00' } },
    ]);
  });

  it('gives a taxed line the standard category and dates VAT on collection for services', async () => {
    const createB2bIntInvoices = vi.fn().mockResolvedValue([{ id: 53 }]);
    await adapter({ createB2bIntInvoices }).declareTransaction(
      'company-1',
      international({ lines: invoice().lines, netTotal: 200, vatTotal: 40, vatOnCollection: true }),
    );
    const payload = createB2bIntInvoices.mock.calls[0][0][0];
    expect(payload.tax_due_date_type_code).toBe('432');
    expect(payload.tax_subtotals).toEqual([
      { taxable_amount: '200.00', tax_amount: '40.00', tax_category: { code: 'S', percent: '20.00' } },
    ]);
  });

  it('declares a credit note with its type code and the invoice it corrects', async () => {
    const createB2bIntInvoices = vi.fn().mockResolvedValue([{ id: 54 }]);
    await adapter({ createB2bIntInvoices }).declareTransaction(
      'company-1',
      international({
        typeId: 'credit-note',
        correctedInvoice: { number: 'INV-2026-0000', issueDate: '2027-09-01' },
      }),
    );
    const payload = createB2bIntInvoices.mock.calls[0][0][0];
    expect(payload.type_code).toBe('381');
    expect(payload.references).toEqual([{ ref_id: 'INV-2026-0000', issue_date: '2027-09-01' }]);
  });

  it('refuses a 0% line with no resolved category rather than guessing its nature', async () => {
    const createB2bIntInvoices = vi.fn();
    const declared = adapter({ createB2bIntInvoices }).declareTransaction(
      'company-1',
      international({ lines: [zeroRatedLine(undefined)] }),
    );
    await expect(declared).rejects.toThrow(/carries no resolved VAT category/);
    expect(createB2bIntInvoices).not.toHaveBeenCalled();
  });

  it('refuses an operation whose buyer country is unknown', async () => {
    const createB2bIntInvoices = vi.fn();
    const declared = adapter({ createB2bIntInvoices }).declareTransaction(
      'company-1',
      international({ buyer: { ...invoice().buyer, countryCode: undefined } }),
    );
    await expect(declared).rejects.toThrow(/country of both parties/);
    expect(createB2bIntInvoices).not.toHaveBeenCalled();
  });

  it('refuses a flow it does not implement, sending nothing', async () => {
    const createB2bIntInvoices = vi.fn();
    const createB2cTransactions = vi.fn();
    const declared = adapter({ createB2bIntInvoices, createB2cTransactions }).declareTransaction(
      'company-1',
      international({ flow: '10.3' }),
    );
    await expect(declared).rejects.toThrow(/flow "10.3" is not implemented/);
    expect(createB2bIntInvoices).not.toHaveBeenCalled();
    expect(createB2cTransactions).not.toHaveBeenCalled();
  });

  it('refuses an accepted invoice with no record id', async () => {
    const createB2bIntInvoices = vi.fn().mockResolvedValue([{}]);
    const declared = adapter({ createB2bIntInvoices }).declareTransaction('company-1', international());
    await expect(declared).rejects.toThrow(/without returning every record id/);
  });
});

describe('SuperPDP e-reporting adapter  -  international B2B payment (flow 10.2)', () => {
  const payment = (overrides: Partial<DeclaredPayment> = {}): DeclaredPayment => ({
    documentId: 'doc-1',
    paymentId: 'pay-1',
    paidAt: '2027-10-05',
    currency: 'EUR',
    amount: 120,
    invoice: invoice({ flow: '10.2', buyer: { ...invoice().buyer, countryCode: 'DE' } }),
    subtotals: [{ vatRatePercent: 20, taxableAmount: 100, vatAmount: 20 }],
    ...overrides,
  });

  it('sends the published create_b2bint_payment shape, never the B2C payment route', async () => {
    const createB2bIntPayments = vi.fn().mockResolvedValue([{ id: 61 }]);
    const createB2cPayments = vi.fn();
    const pushLifecycleStatus = vi.fn();

    const client = { createB2bIntPayments, createB2cPayments, pushLifecycleStatus };
    const result = await adapter(client).declarePayment('company-1', payment());

    expect(createB2cPayments).not.toHaveBeenCalled();
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
    expect(createB2bIntPayments).toHaveBeenCalledWith([
      {
        external_id: 'pay-1',
        invoice_number: 'INV-2026-0001',
        issue_date: '2027-10-01',
        payment_date: '2027-10-05',
        role_code: 'SE',
        subtotals: [{ amount: '120.00', currency_code: 'EUR', tax_percent: '20.00' }],
      },
    ]);
    expect(result.authorityId).toBe('61');
    expect(result.statusText).toMatch(/international payment 61/);
  });

  it('refuses a flow it does not implement, sending nothing', async () => {
    const createB2bIntPayments = vi.fn();
    const declared = adapter({ createB2bIntPayments }).declarePayment(
      'company-1',
      payment({ invoice: invoice({ flow: '10.1' }) }),
    );
    await expect(declared).rejects.toThrow(/flow "10.1" is not implemented/);
    expect(createB2bIntPayments).not.toHaveBeenCalled();
  });

  it('refuses an accepted payment with no record id', async () => {
    const createB2bIntPayments = vi.fn().mockResolvedValue([{}]);
    const declared = adapter({ createB2bIntPayments }).declarePayment('company-1', payment());
    await expect(declared).rejects.toThrow(/without returning every record id/);
  });
});

/** A platform that keeps what it receives, skips a known external id, and can lose an answer. */
function platform() {
  const records: { id: number; external_id?: string; status?: string }[] = [];
  const store = (items: { external_id?: string }[]) =>
    items
      .filter((item) => !records.some((record) => record.external_id === item.external_id))
      .map((item) => {
        const record = { ...item, id: records.length + 1 };
        records.push(record);
        return record;
      });
  return {
    records,
    store,
    create: vi.fn(async (items: { external_id?: string }[]) => store(items)),
    findByExternalIds: vi.fn(
      async (_collection: string, keys: string[]) =>
        new Map(
          records
            .filter((record) => keys.includes(record.external_id as string))
            .map((record) => [record.external_id, record]),
        ),
    ),
  };
}

describe('SuperPDP e-reporting adapter  -  a retried declaration', () => {
  const mixed = invoice({ lines: [line(20, 100), line(20, 50)], lineNatures: ['goods', 'service'] });
  const abroad = { ...invoice().buyer, countryCode: 'DE' };
  const paid: DeclaredPayment = {
    documentId: 'doc-1',
    paymentId: 'pay-1',
    paidAt: '2027-10-05',
    currency: 'EUR',
    amount: 120,
    invoice: invoice(),
    subtotals: [{ vatRatePercent: 20, taxableAmount: 100, vatAmount: 20 }],
  };

  const routes: [string, string, string, (target: ReturnType<typeof adapter>) => Promise<unknown>][] = [
    ['a B2C sale', 'createB2cTransactions', '1, 2', (a) => a.declareTransaction('company-1', mixed)],
    ['a B2C payment', 'createB2cPayments', '1', (a) => a.declarePayment('company-1', paid)],
    [
      'an international invoice',
      'createB2bIntInvoices',
      '1',
      (a) => a.declareTransaction('company-1', invoice({ flow: '10.1', buyer: abroad })),
    ],
    [
      'an international payment',
      'createB2bIntPayments',
      '1',
      (a) => a.declarePayment('company-1', { ...paid, invoice: invoice({ flow: '10.2', buyer: abroad }) }),
    ],
  ];

  // The third case also covers a journal write that failed: the platform answered, the job ran again.
  it.each(routes)('records %s once when the answer was cut off', async (_name, route, reference, declare) => {
    const fake = platform();
    fake.create.mockImplementationOnce(async (items) => {
      fake.store(items);
      throw new Error('timeout');
    });
    const target = adapter({ [route]: fake.create, findByExternalIds: fake.findByExternalIds });

    await expect(declare(target)).rejects.toThrow('timeout');
    const count = fake.records.length;
    await expect(declare(target)).resolves.toMatchObject({ authorityId: reference });
    await expect(declare(target)).resolves.toMatchObject({ authorityId: reference });
    expect(fake.records).toHaveLength(count);
  });

  it('reads the records back when the answer is empty', async () => {
    const fake = platform();
    fake.create.mockImplementationOnce(async (items) => {
      fake.store(items);
      return [];
    });
    const target = adapter({ createB2cTransactions: fake.create, findByExternalIds: fake.findByExternalIds });

    await expect(target.declareTransaction('company-1', mixed)).resolves.toMatchObject({
      authorityId: '1, 2',
    });
  });

  it('reads back only the key a partial answer left out', async () => {
    const fake = platform();
    fake.create.mockImplementationOnce(async (items) => fake.store(items).slice(1));
    const target = adapter({ createB2cTransactions: fake.create, findByExternalIds: fake.findByExternalIds });

    await expect(target.declareTransaction('company-1', mixed)).resolves.toMatchObject({
      authorityId: '1, 2',
    });
    expect(fake.findByExternalIds).toHaveBeenCalledWith('b2c_transactions', ['doc-1-TLB1']);
  });

  it('does not journal a record the administration rejected', async () => {
    const fake = platform();
    fake.records.push({ id: 5, external_id: 'pay-1', status: 'error' });
    const target = adapter({ createB2cPayments: fake.create, findByExternalIds: fake.findByExternalIds });

    await expect(target.declarePayment('company-1', paid)).rejects.toThrow(/B2C payment 5 in error/);
  });
});

describe('SuperPDP e-reporting adapter  -  a retried payment status', () => {
  const line = {
    type_code: 'MEN',
    amount: '60.00',
    value_percent: '20',
    currency_code: 'EUR',
    date: '2027-10-05',
  };
  const status = (statusHistory?: DeclaredPayment['statusHistory']): DeclaredPayment => ({
    documentId: 'doc-1',
    paymentId: 'pay-1',
    paidAt: '2027-10-05',
    currency: 'EUR',
    amount: 60,
    invoice: invoice(),
    subtotals: [{ vatRatePercent: 20, taxableAmount: 50, vatAmount: 10 }],
    lifecycleStatus: 'fr:212',
    deposit: { transportId: 'pdp', reference: '4242' },
    statusHistory,
  });
  const event = (id: number, overrides: Partial<Record<keyof typeof line, string | undefined>> = {}) => ({
    id,
    status_code: 'fr:212',
    details: [{ reported_data: [{ ...line, ...overrides }] }],
  });

  async function declare(
    events: unknown[],
    history?: DeclaredPayment['statusHistory'],
    paidAt = '2027-10-05',
  ) {
    const pushLifecycleStatus = vi.fn().mockResolvedValue({ id: 900 });
    const listInvoiceEvents = vi.fn().mockResolvedValue(events);
    const result = adapter({ pushLifecycleStatus, listInvoiceEvents }).declarePayment('company-1', {
      ...status(history),
      paidAt,
    });
    return { result, pushLifecycleStatus };
  }

  it('journals the event an earlier attempt created, without sending again', async () => {
    const { result, pushLifecycleStatus } = await declare([event(777)]);
    await expect(result).resolves.toMatchObject({ authorityId: '777' });
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
  });

  it('sends when the events are of other amounts, or journaled for another payment', async () => {
    const { result, pushLifecycleStatus } = await declare([event(1, { amount: '12.00' }), event(2)], {
      otherReferences: ['2'],
      undeclaredTwin: false,
    });
    await expect(result).resolves.toMatchObject({ authorityId: '900' });
    expect(pushLifecycleStatus).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an identical payment is not journaled', [event(1)], { otherReferences: [], undeclaredTwin: true }],
    ['two events match', [event(1), event(2)], undefined],
    ['an event carries no received amount', [{ id: 1, status_code: 'fr:212' }], undefined],
    ['a line lacks its amount', [event(1, { amount: undefined })], undefined],
    ['a line lacks its rate', [event(1, { value_percent: undefined })], undefined],
    ['a line lacks its date', [event(1, { date: undefined })], undefined],
  ])('sends nothing and asks for a check when %s', async (_case, events, history) => {
    const { result, pushLifecycleStatus } = await declare(events, history);
    await expect(result).rejects.toThrow(/^To check:/);
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
  });

  it('does not take an undated event of another day for this payment', async () => {
    const earlierDay = event(1, { date: undefined });
    const { result, pushLifecycleStatus } = await declare([earlierDay], undefined, '2027-10-06');
    await expect(result).rejects.toThrow(/^To check:/);
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
  });

  it('sends a payment whose only look-alike is dated another day', async () => {
    const { result, pushLifecycleStatus } = await declare([event(1)], undefined, '2027-10-06');
    await expect(result).resolves.toMatchObject({ authorityId: '900' });
    expect(pushLifecycleStatus).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the events cannot be read', async () => {
    const pushLifecycleStatus = vi.fn();
    const listInvoiceEvents = vi.fn().mockRejectedValue(new Error('SuperPDP 500'));
    await expect(
      adapter({ pushLifecycleStatus, listInvoiceEvents }).declarePayment('company-1', status()),
    ).rejects.toThrow('SuperPDP 500');
    expect(pushLifecycleStatus).not.toHaveBeenCalled();
  });
});

describe('SuperPDP e-reporting adapter  -  VAT regime sync', () => {
  it('maps the company profile regime to the platform vocabulary', async () => {
    const updateCompanyVatRegime = vi.fn().mockResolvedValue({});
    await adapter({ updateCompanyVatRegime }).syncCompanyProfile?.('company-1', {
      vatRegime: 'REAL_QUARTERLY',
      vatOnDebits: true,
    });
    expect(updateCompanyVatRegime).toHaveBeenCalledWith({
      vat_regime: 'quarterly',
      has_vat_on_debits: true,
    });
  });

  it('refuses the abolished simplified regime, sending nothing', async () => {
    const updateCompanyVatRegime = vi.fn();
    await expect(
      adapter({ updateCompanyVatRegime }).syncCompanyProfile?.('company-1', {
        vatRegime: 'SIMPLIFIED',
        vatOnDebits: false,
      }),
    ).rejects.toThrow(/no published SuperPDP equivalent/);
    expect(updateCompanyVatRegime).not.toHaveBeenCalled();
  });

  it('refuses a regime with no published equivalent instead of leaving the platform on a wrong schedule', async () => {
    await expect(
      adapter({ updateCompanyVatRegime: vi.fn() }).syncCompanyProfile?.('company-1', {
        vatRegime: 'SOMETHING_ELSE',
        vatOnDebits: false,
      }),
    ).rejects.toThrow(/no published SuperPDP equivalent/);
  });
});
