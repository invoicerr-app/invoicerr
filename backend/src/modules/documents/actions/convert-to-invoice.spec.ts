import { vi, type Mock } from 'vitest';

import {
  mockInvoicesRaisedFromQuote,
  mockNoInvoiceRaisedYet,
  mockQuote,
  raisedInvoiceRow,
} from '../__tests__/quote-action-fixtures';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import * as persistence from '../persistence';
import { computeDocumentTotals } from '../totals/compute-totals';
import { ActionRegistry } from './action-registry';
import { registerConvertToInvoiceAction } from './convert-to-invoice';

vi.mock('../persistence');
// The new invoice's default due date reads the company row, which these unit tests do not create.
vi.mock('@/modules/company/payment-terms/load-payment-terms', () => ({
  defaultInvoiceDueDate: vi.fn(async () => undefined),
}));

/**
 * Direct coverage of the handler itself - the same style request-deposit.spec.ts uses (resolve the
 * handler off a bare `ActionRegistry`, call it with a hand-built ActionContext, mock only the Prisma
 * boundary). This file is about the ONE rule that did not exist before issue #953: a quote may be
 * converted to an invoice AT MOST ONCE, whatever its status allows.
 */
function buildRegistry() {
  const registry = new ActionRegistry();
  registerConvertToInvoiceAction(registry);
  return registry;
}

function runConvert() {
  const handler = buildRegistry().resolve('quote', 'convert-to-invoice')!;
  return handler({
    companyId: 'company-1',
    typeId: 'quote',
    documentId: 'quote-1',
    data: {},
    params: {},
  });
}

/** Converts the mocked quote and returns the data of the invoice draft that was persisted. */
async function convertedInvoiceData() {
  (persistence.upsertDocument as Mock).mockResolvedValue({ id: 'invoice-1' });
  await runConvert();
  return (persistence.upsertDocument as Mock).mock.calls[0][4] as { lines: Array<Record<string, unknown>> };
}

const line = (quantity: number, option?: string) => ({
  description: 'Service',
  quantity,
  unitPrice: 0.125,
  vatRate: '20',
  ...(option ? { option } : {}),
});

beforeEach(() => {
  mockNoInvoiceRaisedYet();
});
afterEach(() => vi.resetAllMocks());

describe('convert-to-invoice', () => {
  it('creates the invoice draft when nothing has been raised from this quote yet', async () => {
    mockQuote({ lines: [{ description: 'Service', quantity: 1, unitPrice: 100, vatRate: '20' }] });
    (persistence.upsertDocument as Mock).mockResolvedValue({
      id: 'invoice-1',
      typeId: 'invoice',
      status: 'draft',
      data: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await runConvert();

    expect(result.changed).toBe(true);
    expect(persistence.upsertDocument).toHaveBeenCalledTimes(1);
  });

  it('refuses (409) to convert the same quote twice (issue #953)', async () => {
    mockQuote({ lines: [{ description: 'Service', quantity: 1, unitPrice: 100, vatRate: '20' }] });
    mockInvoicesRaisedFromQuote([
      raisedInvoiceRow({
        data: { lines: [{ description: 'Service', quantity: 1, unitPrice: 100, vatRate: '20' }] },
      }),
    ]);

    await expect(runConvert()).rejects.toMatchObject({ status: 409 });
    await expect(runConvert()).rejects.toThrow(/Refusing to invoice the same quote twice/);
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'old rounding rule, accepted option',
      quote: {
        linePriceRoundedFirst: true,
        acceptedOption: 'Premium',
        lines: [line(100), line(10, 'Basic'), line(1000, 'Premium')],
      },
      unitPrices: [0.13, 0.13],
      grossMinor: 17160,
    },
    {
      name: 'old rounding rule, no option',
      quote: { linePriceRoundedFirst: true, lines: [line(1000)] },
      unitPrices: [0.13],
      grossMinor: 15600,
    },
    {
      name: 'current rounding rule',
      quote: { linePriceRoundedFirst: false, lines: [line(1000)] },
      unitPrices: [0.125],
      grossMinor: 15000,
    },
  ])('keeps the quote total on the invoice: $name', async ({ quote, unitPrices, grossMinor }) => {
    mockQuote(quote);

    const data = await convertedInvoiceData();

    expect(data.lines.map((l) => l.unitPrice)).toEqual(unitPrices);
    expect(computeDocumentTotals(buildInvoiceDescriptor(), data).grossMinor).toBe(grossMinor);
  });

  it('writes no invoice from a quote in a currency that is not in force', async () => {
    mockQuote({
      currency: 'HRK',
      lines: [{ description: 'Service', quantity: 1, unitPrice: 100, vatRate: '20' }],
    });

    await expect(runConvert()).rejects.toThrow('"HRK" is not a currency in force');
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });
});
