import { vi, type Mock } from 'vitest';

import { BadRequestException } from '@nestjs/common';

import { DocumentInstanceResult } from '../actions/action-registry';
import { ROW_ID_KEY } from '../row-selection/row-selection';
import * as persistence from '../persistence';
import { filterLikeListAllDocuments } from '../__tests__/fake-document-instance-table';
import * as settlementCredits from '../settlement/credits';
import * as settlementPayments from '../settlement/payments';
import { DocumentPaymentResult } from '../settlement/payments';
import { buildAccountingExport } from './accounting-export.service';
import * as clientLabels from './client-labels';

/**
 * Same mocking discipline as `settlement/client-statement.spec.ts` (this file's own model): `../
 * persistence` and `../settlement/payments` fully mocked (both reach Prisma directly), `../settlement/
 * credits` mocked ONLY for `listCreditNotes` (the one function here that reaches Prisma) —
 * `creditsForInvoiceFromNotes`/`toSettlementCreditInputs` stay the REAL, already-proven implementation
 * (credits.spec.ts), so this file never re-litigates rules that module already owns. `./client-labels`
 * is mocked wholesale — it is this feature's OWN new Prisma boundary (`prisma.client.findMany`).
 */
vi.mock('../persistence');
vi.mock('../settlement/payments');
vi.mock('../settlement/credits', async () => {
  const actual = await vi.importActual('../settlement/credits');
  return { ...actual, listCreditNotes: vi.fn() };
});
vi.mock('./client-labels');

const listAllDocuments = persistence.listAllDocuments as Mock;

/** Hands the code under test only the rows the QUERY would have returned. The client/status/type
 *  narrowing moved into SQL when the read stopped being capped, so a mock returning a fixture
 *  verbatim would feed it rows production never sees. Fixtures here stay small on purpose — they
 *  prove the rules around the read; the cap-crossing fixtures live in `*.read-cap.spec.ts`. */
function seedDocuments(rows: DocumentInstanceResult[]): void {
  listAllDocuments.mockImplementation(async (_companyId: string, options = {}) =>
    filterLikeListAllDocuments(rows, options),
  );
  findOwnedDocumentsByIds.mockImplementation(async (_companyId: string, ids: string[]) =>
    rows.filter((row) => ids.includes(row.id)),
  );
}

const findOwnedDocumentsByIds = persistence.findOwnedDocumentsByIds as Mock;
const sumPaidMinorByDocument = settlementPayments.sumPaidMinorByDocument as Mock;
const listPaymentsInRange = settlementPayments.listPaymentsInRange as Mock;
const listCreditNotes = settlementCredits.listCreditNotes as Mock;
const resolveClientLabels = clientLabels.resolveClientLabels as Mock;

// Two lines: 100 EUR net (20% VAT -> 120 gross, 12000 minor) and 50 EUR net (20% VAT -> 60 gross,
// 6000 minor) — full gross 18000 minor, the same fixture `client-statement.spec.ts`/`credits.spec.ts`
// already use.
function invoiceData(overrides: Record<string, unknown> = {}) {
  return {
    client: 'client-1',
    issueDate: '2026-03-15',
    dueDate: '2026-04-15',
    currency: 'EUR',
    lines: [
      { [ROW_ID_KEY]: 'line-1', description: 'Widget', quantity: 1, unitPrice: 100, vatRate: '20' },
      { [ROW_ID_KEY]: 'line-2', description: 'Gadget', quantity: 1, unitPrice: 50, vatRate: '20' },
    ],
    ...overrides,
  };
}

function invoice(
  overrides: Partial<DocumentInstanceResult> & { data: Record<string, unknown> },
): DocumentInstanceResult {
  return {
    id: 'inv-1',
    typeId: 'invoice',
    status: 'sent',
    displayNumber: 'INV-2026-0001',
    createdAt: new Date('2026-03-01'),
    updatedAt: new Date('2026-03-01'),
    ...overrides,
  };
}

function creditNote(
  overrides: Partial<DocumentInstanceResult> & { data: Record<string, unknown> },
): DocumentInstanceResult {
  return {
    id: 'cn-1',
    typeId: 'credit-note',
    status: 'sent',
    displayNumber: 'CN-2026-0001',
    createdAt: new Date('2026-03-20'),
    updatedAt: new Date('2026-03-20'),
    ...overrides,
  };
}

function payment(overrides: Partial<DocumentPaymentResult> = {}): DocumentPaymentResult {
  return {
    id: 'pay-1',
    documentId: 'inv-1',
    amountMinor: 12000,
    currency: 'EUR',
    documentAmountMinor: 12000,
    conversionRate: null,
    conversionRateAsOf: null,
    conversionSource: null,
    method: 'bank_transfer',
    paidAt: new Date('2026-03-25T10:00:00.000Z'),
    note: null,
    createdAt: new Date('2026-03-25T10:00:00.000Z'),
    ...overrides,
  };
}

beforeEach(() => {
  listAllDocuments.mockReset().mockResolvedValue([]);
  findOwnedDocumentsByIds.mockReset().mockResolvedValue([]);
  sumPaidMinorByDocument.mockReset().mockResolvedValue(new Map());
  listPaymentsInRange.mockReset().mockResolvedValue([]);
  listCreditNotes.mockReset().mockResolvedValue([]);
  resolveClientLabels.mockReset().mockResolvedValue(new Map());
});

const HEADER = 'type,reference,date,client,currency,net,vat,gross,paid,method,status';

describe('buildAccountingExport — validation', () => {
  it('rejects a missing "from"', async () => {
    await expect(buildAccountingExport('company-1', '', '2026-03-31')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a malformed "to"', async () => {
    await expect(buildAccountingExport('company-1', '2026-03-01', '31/03/2026')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects "from" after "to"', async () => {
    await expect(buildAccountingExport('company-1', '2026-04-01', '2026-03-01')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('buildAccountingExport — an empty period', () => {
  it('produces a header-only CSV when nothing falls in range', async () => {
    const csv = await buildAccountingExport('company-1', '2026-01-01', '2026-01-31');
    expect(csv).toBe(HEADER);
  });
});

describe('buildAccountingExport — invoices', () => {
  it("an invoice's own issueDate inside the period appears, with amounts from computeDocumentTotals", async () => {
    seedDocuments([invoice({ data: invoiceData({ issueDate: '2026-03-15' }) })]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    const line = csv.split('\n')[1];

    // 100+50 = 150.00 net, 20% VAT = 30.00, gross 180.00 — computeDocumentTotals's own arithmetic,
    // never re-derived by this file.
    expect(line).toBe('invoice,INV-2026-0001,2026-03-15,client-1,EUR,150.00,30.00,180.00,,,outstanding');
  });

  it("an invoice whose own issueDate is OUTSIDE the period is excluded, even though it's the only invoice", async () => {
    seedDocuments([invoice({ data: invoiceData({ issueDate: '2026-02-15' }) })]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv).toBe(HEADER);
  });

  it.each(['validated', 'sending', 'send_failed'])(
    'an issued invoice in status "%s" appears, although it has not been delivered',
    async (status) => {
      seedDocuments([invoice({ status, data: invoiceData() })]);

      const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');

      expect(csv.split('\n')[1]).toBe(
        'invoice,INV-2026-0001,2026-03-15,client-1,EUR,150.00,30.00,180.00,,,outstanding',
      );
    },
  );

  it('a DRAFT invoice never appears — never issued, nothing real to export yet', async () => {
    seedDocuments([
      invoice({ id: 'draft-1', status: 'draft', data: invoiceData({ issueDate: '2026-03-15' }) }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv).toBe(HEADER);
  });

  it('a CANCELLED invoice never appears — nothing owed on a void document', async () => {
    seedDocuments([
      invoice({ id: 'void-1', status: 'cancelled', data: invoiceData({ issueDate: '2026-03-15' }) }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv).toBe(HEADER);
  });

  it('issueDate range boundaries are inclusive', async () => {
    seedDocuments([
      invoice({ id: 'first-day', data: invoiceData({ issueDate: '2026-03-01' }) }),
      invoice({ id: 'last-day', data: invoiceData({ issueDate: '2026-03-31' }) }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv.split('\n')).toHaveLength(3); // header + both invoices
  });

  it("a partially paid invoice's status is 'outstanding'; a fully paid one is 'settled' — computeSettlement, never re-derived", async () => {
    seedDocuments([
      invoice({ id: 'partial', data: invoiceData({ issueDate: '2026-03-15' }) }),
      invoice({ id: 'full', data: invoiceData({ issueDate: '2026-03-16' }) }),
    ]);
    sumPaidMinorByDocument.mockResolvedValue(
      new Map([
        ['partial', 5000],
        ['full', 18000],
      ]),
    );

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    const lines = csv.split('\n').slice(1);

    expect(lines.find((line) => line.includes('2026-03-15'))).toContain('outstanding');
    expect(lines.find((line) => line.includes('2026-03-16'))).toContain('settled');
  });

  it("resolves the invoice's client id to a real label, in one batched call", async () => {
    seedDocuments([invoice({ data: invoiceData({ issueDate: '2026-03-15' }) })]);
    resolveClientLabels.mockResolvedValue(new Map([['client-1', 'Acme Corp']]));

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');

    expect(csv.split('\n')[1]).toContain('Acme Corp');
    expect(resolveClientLabels).toHaveBeenCalledWith('company-1', ['client-1']);
  });
});

describe('buildAccountingExport — credit notes', () => {
  it("a credit note's OWN issueDate governs, independent of its invoice's issueDate", async () => {
    // The invoice was issued in FEBRUARY (outside this export's March period) — but the credit note
    // correcting it was issued in March, so only the credit note appears.
    seedDocuments([invoice({ data: invoiceData({ issueDate: '2026-02-01' }) })]);
    listCreditNotes.mockResolvedValue([
      creditNote({
        data: { invoice: 'inv-1', issueDate: '2026-03-10', currency: 'EUR', correctedLines: ['line-2'] },
      }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    const lines = csv.split('\n');

    expect(lines).toHaveLength(2); // header + the credit note only, never the (out-of-period) invoice
    // 50 EUR net, 20% VAT -> 60.00 gross for the ONE selected line — settlement/credits.ts's own
    // `computeCreditedAmountMinor`, never re-derived here.
    expect(lines[1]).toBe('credit-note,CN-2026-0001,2026-03-10,client-1,EUR,-50.00,-10.00,-60.00,,,settled');
  });

  it('a credit note follows the line rounding rule of the invoice it corrects', async () => {
    const lines = [
      { [ROW_ID_KEY]: 'line-1', description: 'Widget', quantity: 3, unitPrice: 0.334, vatRate: '20' },
    ];
    seedDocuments([
      invoice({ linePriceRoundedFirst: true, data: invoiceData({ issueDate: '2026-02-01', lines }) }),
    ]);
    listCreditNotes.mockResolvedValue([
      creditNote({
        data: { invoice: 'inv-1', issueDate: '2026-03-10', currency: 'EUR', correctedLines: ['line-1'] },
      }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');

    expect(csv.split('\n')[1]).toBe(
      'credit-note,CN-2026-0001,2026-03-10,client-1,EUR,-0.99,-0.20,-1.19,,,settled',
    );
  });

  it('a credit note pointing at an unresolvable invoice contributes nothing — skipped, no crash', async () => {
    seedDocuments([]); // the invoice it names doesn't exist in this company's set
    listCreditNotes.mockResolvedValue([
      creditNote({ data: { invoice: 'ghost-invoice', issueDate: '2026-03-10', currency: 'EUR' } }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv).toBe(HEADER);
  });

  it.each(['sending', 'send_failed'])(
    'a linked credit note in status "%s" appears, although it has not been delivered',
    async (status) => {
      seedDocuments([invoice({ data: invoiceData({ issueDate: '2026-02-01' }) })]);
      listCreditNotes.mockResolvedValue([
        creditNote({
          status,
          data: { invoice: 'inv-1', issueDate: '2026-03-10', currency: 'EUR', correctedLines: ['line-2'] },
        }),
      ]);

      const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');

      expect(csv.split('\n')).toEqual([
        HEADER,
        'credit-note,CN-2026-0001,2026-03-10,client-1,EUR,-50.00,-10.00,-60.00,,,settled',
      ]);
    },
  );

  it.each(['sending', 'sent', 'send_failed'])(
    'a free credit note in status "%s" appears, priced from its own lines',
    async (status) => {
      listCreditNotes.mockResolvedValue([
        creditNote({
          status,
          data: {
            client: 'client-2',
            issueDate: '2026-03-10',
            currency: 'EUR',
            lines: [{ description: 'Gesture', quantity: 1, unitPrice: 10, vatRate: '20' }],
          },
        }),
      ]);

      const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');

      expect(csv.split('\n')).toEqual([
        HEADER,
        'credit-note,CN-2026-0001,2026-03-10,client-2,EUR,-10.00,-2.00,-12.00,,,settled',
      ]);
    },
  );

  it('a credit note on a CANCELLED invoice never appears, like the invoice itself', async () => {
    seedDocuments([invoice({ status: 'cancelled', data: invoiceData() })]);
    listCreditNotes.mockResolvedValue([
      creditNote({
        data: { invoice: 'inv-1', issueDate: '2026-03-20', currency: 'EUR', correctedLines: ['line-2'] },
      }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv).toBe(HEADER);
  });

  it('a DRAFT credit note never appears, linked or free', async () => {
    seedDocuments([invoice({ data: invoiceData({ issueDate: '2026-02-01' }) })]);
    listCreditNotes.mockResolvedValue([
      creditNote({
        status: 'draft',
        data: { invoice: 'inv-1', issueDate: '2026-03-10', currency: 'EUR', correctedLines: ['line-2'] },
      }),
      creditNote({ id: 'cn-free', status: 'draft', data: { issueDate: '2026-03-10', currency: 'EUR' } }),
    ]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv).toBe(HEADER);
  });
});

describe('buildAccountingExport — payments', () => {
  it("a payment inside the period appears, using documentAmountMinor and the document's own currency", async () => {
    seedDocuments([invoice({ data: invoiceData({ issueDate: '2026-01-01' }) })]); // out of period
    listPaymentsInRange.mockResolvedValue([
      // A converted payment: 100.00 USD received, pinned at 92.00 EUR against the (EUR) invoice.
      payment({
        amountMinor: 10000,
        currency: 'USD',
        documentAmountMinor: 9200,
        paidAt: new Date('2026-03-25'),
      }),
    ]);
    findOwnedDocumentsByIds.mockResolvedValue([invoice({ data: invoiceData({ issueDate: '2026-01-01' }) })]);

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    const lines = csv.split('\n');

    expect(lines).toHaveLength(2); // header + the payment only (the invoice itself is out of period)
    // paid = 92.00 EUR (documentAmountMinor/EUR), NEVER 100.00 USD (the raw amountMinor/currency).
    expect(lines[1]).toBe('payment,INV-2026-0001,2026-03-25,client-1,EUR,,,,92.00,bank_transfer,');
  });

  it('a payment whose paidAt is outside the period never appears — listPaymentsInRange already filtered it, but prove the plumbing', async () => {
    listPaymentsInRange.mockResolvedValue([]); // the mock IS the filter — this proves the call site uses it
    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv).toBe(HEADER);
    expect(listPaymentsInRange).toHaveBeenCalledWith(
      'company-1',
      new Date('2026-03-01T00:00:00.000Z'),
      new Date('2026-03-31T23:59:59.999Z'),
    );
  });

  it('a payment with no resolvable document still appears, falling back to the raw documentId as its reference', async () => {
    listPaymentsInRange.mockResolvedValue([payment({ documentId: 'deleted-doc' })]);
    findOwnedDocumentsByIds.mockResolvedValue([]); // the document is gone

    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');
    expect(csv.split('\n')[1]).toContain('deleted-doc');
  });
});

describe('buildAccountingExport: imported documents', () => {
  const importedInvoice = invoice({
    id: 'inv-old',
    status: 'imported',
    displayNumber: 'OLD-1',
    data: invoiceData({ issueDate: '2026-03-02' }),
  });
  const creditNotes = [
    creditNote({
      id: 'cn-on-imported',
      displayNumber: 'CN-1',
      data: { invoice: 'inv-old', issueDate: '2026-03-10', currency: 'EUR', correctedLines: ['line-2'] },
    }),
    creditNote({
      id: 'cn-imported-linked',
      status: 'imported',
      displayNumber: 'OLD-CN-1',
      data: { invoice: 'inv-old', issueDate: '2026-03-11', currency: 'EUR', correctedLines: ['line-1'] },
    }),
    creditNote({
      id: 'cn-imported-free',
      status: 'imported',
      displayNumber: 'OLD-CN-2',
      data: {
        client: 'client-2',
        issueDate: '2026-03-12',
        currency: 'EUR',
        lines: [{ description: 'Gesture', quantity: 1, unitPrice: 10, vatRate: '20' }],
      },
    }),
    creditNote({
      id: 'cn-imported-earlier',
      status: 'imported',
      displayNumber: 'OLD-CN-0',
      data: { issueDate: '2026-02-12', currency: 'EUR' },
    }),
  ];

  beforeEach(() => {
    seedDocuments([importedInvoice]);
    listCreditNotes.mockResolvedValue(creditNotes);
    listPaymentsInRange.mockResolvedValue([payment({ documentId: 'inv-old' })]);
    findOwnedDocumentsByIds.mockImplementation(async (_companyId: string, ids: string[]) =>
      ids.includes('inv-old') ? [importedInvoice] : [],
    );
  });

  it('leaves them out by default, keeping their payments and the credit notes issued here', async () => {
    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31');

    expect(csv.split('\n')).toEqual([
      HEADER,
      'credit-note,CN-1,2026-03-10,client-1,EUR,-50.00,-10.00,-60.00,,,settled',
      'payment,OLD-1,2026-03-25,client-1,EUR,,,,120.00,bank_transfer,',
    ]);
  });

  it('lists imported invoices, imported credit notes and the credit notes on them when asked to', async () => {
    const csv = await buildAccountingExport('company-1', '2026-03-01', '2026-03-31', true);

    expect(csv.split('\n')).toEqual([
      HEADER,
      'invoice,OLD-1,2026-03-02,client-1,EUR,150.00,30.00,180.00,,,outstanding',
      'credit-note,CN-1,2026-03-10,client-1,EUR,-50.00,-10.00,-60.00,,,settled',
      'credit-note,OLD-CN-1,2026-03-11,client-1,EUR,-100.00,-20.00,-120.00,,,settled',
      'credit-note,OLD-CN-2,2026-03-12,client-2,EUR,-10.00,-2.00,-12.00,,,settled',
      'payment,OLD-1,2026-03-25,client-1,EUR,,,,120.00,bank_transfer,',
    ]);
  });
});

describe('buildAccountingExport — scoping', () => {
  it('scopes every read by the given companyId', async () => {
    await buildAccountingExport('company-42', '2026-03-01', '2026-03-31');

    expect(listAllDocuments).toHaveBeenCalledWith('company-42', {
      typeId: 'invoice',
      status: ['validated', 'sending', 'sent', 'send_failed'],
    });
    expect(listCreditNotes).toHaveBeenCalledWith('company-42');
    expect(sumPaidMinorByDocument).toHaveBeenCalledWith('company-42', []);
    expect(listPaymentsInRange).toHaveBeenCalledWith('company-42', expect.any(Date), expect.any(Date));
  });
});
