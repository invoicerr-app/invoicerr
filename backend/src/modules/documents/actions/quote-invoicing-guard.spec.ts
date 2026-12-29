import { vi } from 'vitest';

import {
  documentInstanceRow,
  seedDocumentInstances,
} from '../__tests__/fake-document-instance-table';
import { ROW_ID_KEY } from '../row-selection/row-selection';
import { ActionRegistry } from './action-registry';
import { registerConvertToInvoiceAction } from './convert-to-invoice';
import { registerRequestDepositAction } from './request-deposit';
import { registerRequestInstallmentsAction } from './request-installments';

// The real persistence layer runs here: which rows the guard reads is what is under test.
const { created } = vi.hoisted(() => ({ created: [] as Record<string, unknown>[] }));
vi.mock('@/prisma/prisma.service', async () => {
  const { fakeDocumentInstanceDelegate } = await import('../__tests__/fake-document-instance-table');
  return {
    __esModule: true,
    default: {
      documentInstance: {
        ...fakeDocumentInstanceDelegate,
        create: async ({ data }: { data: Record<string, unknown> }) => {
          created.push(data.data as Record<string, unknown>);
          return { id: `created-${created.length}`, ...data };
        },
      },
    },
  };
});
vi.mock('@/modules/company/payment-terms/load-payment-terms', () => ({
  defaultInvoiceDueDate: vi.fn(async () => undefined),
}));

// Net 1000.00 with no VAT, so the figures read as the amounts the client is asked for.
const quote = documentInstanceRow({
  id: 'quote-1',
  typeId: 'quote',
  status: 'accepted',
  data: {
    client: 'client-1',
    currency: 'EUR',
    lines: [{ description: 'Service', quantity: 1, unitPrice: 1000 }],
  },
});

const fromQuote = { client: 'client-1', currency: 'EUR', origin: { entity: 'quote', id: 'quote-1' } };

function deposit(status: string) {
  return documentInstanceRow({
    id: 'deposit-1',
    status,
    data: {
      ...fromQuote,
      depositPercent: 30,
      lines: [
        { [ROW_ID_KEY]: 'row-1', description: 'Deposit', quantity: 1, unitPrice: 200 },
        { [ROW_ID_KEY]: 'row-2', description: 'Deposit', quantity: 1, unitPrice: 100 },
      ],
    },
  });
}

function creditNote(status: string, correctedLines: string[], invoice = 'deposit-1') {
  return documentInstanceRow({
    id: `note-${correctedLines.join('-')}`,
    typeId: 'credit-note',
    status,
    data: { invoice, correctedLines, currency: 'EUR' },
  });
}

function run(actionId: string, params: Record<string, unknown> = {}) {
  const registry = new ActionRegistry();
  registerConvertToInvoiceAction(registry);
  registerRequestDepositAction(registry);
  registerRequestInstallmentsAction(registry);
  return registry.resolve('quote', actionId)!({
    companyId: 'company-1',
    typeId: 'quote',
    documentId: 'quote-1',
    data: {},
    params,
  });
}

const installments = () =>
  run('request-installments', {
    milestones: [
      { percent: 50, dueDate: '2026-10-01' },
      { percent: 50, dueDate: '2026-11-01' },
    ],
  });

const billedUnitPrices = () =>
  created.map((data) => (data.lines as { unitPrice: number }[])[0].unitPrice);

beforeEach(() => {
  created.length = 0;
});

describe('quote invoicing guard: cancelled invoices', () => {
  it('a cancelled deposit is not deducted from the installment plan', async () => {
    seedDocumentInstances([quote, deposit('cancelled')]);

    await installments();

    expect(billedUnitPrices()).toEqual([500, 500]);
  });

  it.each([
    ['convert-to-invoice', {}],
    ['request-deposit', { percent: 30 }],
  ])('a cancelled invoice does not block "%s"', async (actionId, params) => {
    seedDocumentInstances([quote, deposit('cancelled')]);

    await run(actionId, params);

    expect(created).toHaveLength(1);
  });

  it('a deposit that is not cancelled still blocks a conversion', async () => {
    seedDocumentInstances([quote, deposit('sent')]);

    await expect(run('convert-to-invoice')).rejects.toMatchObject({ status: 409 });
  });
});

describe('quote invoicing guard: credit notes on the deposit', () => {
  it.each(['sending', 'sent', 'send_failed'])(
    'deducts the deposit net of an issued credit note ("%s")',
    async (status) => {
      // 300 deposit, 100 credited: the client still owes 200 of it, so 800 is left to bill.
      seedDocumentInstances([quote, deposit('sent'), creditNote(status, ['row-2'])]);

      await installments();

      expect(billedUnitPrices()).toEqual([400, 400]);
    },
  );

  it('bills the whole quote again once the deposit is fully credited', async () => {
    seedDocumentInstances([quote, deposit('sent'), creditNote('sent', ['row-1', 'row-2'])]);

    await installments();

    expect(billedUnitPrices()).toEqual([500, 500]);
  });

  it('ignores a draft credit note and a credit note on another invoice', async () => {
    seedDocumentInstances([
      quote,
      deposit('sent'),
      creditNote('draft', ['row-2']),
      creditNote('sent', ['row-1'], 'other-invoice'),
    ]);

    await installments();

    expect(billedUnitPrices()).toEqual([350, 350]);
  });
});
