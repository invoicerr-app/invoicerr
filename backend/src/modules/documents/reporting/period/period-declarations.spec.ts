import { describe, expect, it } from 'vitest';

import { AggregationDocument, PeriodSource } from './aggregate';
import { PeriodExportFormatRegistry } from './export-format';
import { genericCsvFormat } from './generic-csv-format';
import {
  exportPeriodDeclaration,
  listPeriodDeclarations,
  markPeriodFiled,
  NewPeriodDeclaration,
  PeriodChangedSinceExportError,
  PeriodDeclarationDeps,
  PeriodDeclarationRecord,
  PeriodHasUndeterminedDocumentsError,
  PeriodNotEndedError,
  PeriodNotExportedError,
  PeriodObligationNotFoundError,
} from './period-declarations';
import { fixtureObligation, line, monthDocuments } from './period-test-fixtures';

const COMPANY = 'company-1';
const PERIOD = '2026-03';

function harness(today = '2026-04-10') {
  const records: PeriodDeclarationRecord[] = [];
  const state = { today, documents: monthDocuments(), undetermined: [] as PeriodSource['undetermined'] };
  const obligation = fixtureObligation();

  const deps: PeriodDeclarationDeps = {
    store: {
      async latestPerPeriod(companyId, obligationId) {
        const latest = new Map<string, PeriodDeclarationRecord>();
        for (const record of records) {
          if (record.companyId !== companyId || record.obligationId !== obligationId) continue;
          const current = latest.get(record.periodKey);
          if (!current || current.version < record.version) latest.set(record.periodKey, record);
        }
        return [...latest.values()];
      },
      async latest(companyId, obligationId, periodKey) {
        const matching = records.filter(
          (r) => r.companyId === companyId && r.obligationId === obligationId && r.periodKey === periodKey,
        );
        return matching.sort((a, b) => b.version - a.version)[0] ?? null;
      },
      async create(input: NewPeriodDeclaration) {
        const record = {
          ...input,
          id: `p-${records.length + 1}`,
          status: 'exported' as const,
          exportedAt: new Date('2026-04-10T08:00:00Z'),
          filedAt: null,
        };
        records.push(record);
        return record;
      },
      async markFiled(id, filedAt) {
        const record = records.find((r) => r.id === id);
        if (!record) throw new Error('missing');
        record.status = 'filed';
        record.filedAt = filedAt;
        return record;
      },
    },
    obligationsFor: async () => [obligation],
    loadSources: async (_companyId, _obligation, keys) =>
      new Map(
        keys.map((key) => [
          key,
          key === PERIOD
            ? { documents: state.documents, undetermined: state.undetermined }
            : { documents: [], undetermined: [] },
        ]),
      ),
    loadCompany: async () => ({ name: 'Seller', profile: {} }),
    formats: new PeriodExportFormatRegistry([genericCsvFormat]),
    today: () => state.today,
    now: () => new Date('2026-04-12T09:00:00Z'),
  };
  return { deps, state, records };
}

const request = { obligationId: 'fixture:summary', periodKey: PERIOD };

function lateInvoice(): AggregationDocument {
  return {
    documentId: 'inv-3',
    label: 'INV-3',
    sign: 1,
    currency: 'EUR',
    buyerVatId: 'BUYER-B',
    lines: [line('goods', 1000)],
  };
}

async function statusOf(deps: PeriodDeclarationDeps) {
  const entry = (await listPeriodDeclarations(deps, COMPANY)).find((e) => e.periodKey === PERIOD);
  return entry?.status;
}

describe('exportPeriodDeclaration', () => {
  it('exports the month of two invoices and a credit note as the expected CSV, version 1', async () => {
    const { deps, records } = harness();
    const { file, record } = await exportPeriodDeclaration(deps, COMPANY, request);
    expect(file.content).toBe(
      'buyerVatId,supplyKind,amount,currency,documents\n' +
        'BUYER-A,goods,71,EUR,2\n' +
        'BUYER-A,service,20,EUR,1\n' +
        'BUYER-B,goods,50,EUR,1\n',
    );
    expect(file.filename).toBe('fixture-summary-2026-03-v1.csv');
    expect(record).toMatchObject({ version: 1, status: 'exported', rowCount: 3, channelId: 'generic-csv' });
    expect(records).toHaveLength(1);
  });

  it('serves the same version again while nothing changed and nothing was filed', async () => {
    const { deps, records } = harness();
    const first = await exportPeriodDeclaration(deps, COMPANY, request);
    const second = await exportPeriodDeclaration(deps, COMPANY, request);
    expect(second.file).toEqual(first.file);
    expect(records).toHaveLength(1);
  });

  it('creates version 2 after a document is issued into the exported month', async () => {
    const { deps, state, records } = harness();
    await exportPeriodDeclaration(deps, COMPANY, request);
    state.documents = [...state.documents, lateInvoice()];
    const second = await exportPeriodDeclaration(deps, COMPANY, request);
    expect(second.record.version).toBe(2);
    expect(second.file.filename).toBe('fixture-summary-2026-03-v2.csv');
    expect(second.file.content).toContain('BUYER-B,goods,60,EUR,2\n');
    expect(records.map((r) => r.version)).toEqual([1, 2]);
  });

  it('creates version 2 when the period is exported again after being marked filed', async () => {
    const { deps, records } = harness();
    await exportPeriodDeclaration(deps, COMPANY, request);
    await markPeriodFiled(deps, COMPANY, request);
    const again = await exportPeriodDeclaration(deps, COMPANY, request);
    expect(again.record).toMatchObject({ version: 2, status: 'exported', filedAt: null });
    expect(records[0].status).toBe('filed');
  });

  it('refuses while a document cannot be counted without a guess, naming it', async () => {
    const { deps, state } = harness();
    state.documents = [{ ...monthDocuments()[1], currency: 'USD' }];
    const failure = await exportPeriodDeclaration(deps, COMPANY, request).catch((error) => error);
    expect(failure).toBeInstanceOf(PeriodHasUndeterminedDocumentsError);
    expect(failure.getResponse().undetermined[0]).toMatchObject({ documentId: 'inv-2' });
  });

  it('refuses a period that has not ended, an unknown obligation and a malformed key', async () => {
    const { deps } = harness('2026-03-31');
    await expect(exportPeriodDeclaration(deps, COMPANY, request)).rejects.toBeInstanceOf(PeriodNotEndedError);
    await expect(
      exportPeriodDeclaration(deps, COMPANY, { obligationId: 'other', periodKey: PERIOD }),
    ).rejects.toBeInstanceOf(PeriodObligationNotFoundError);
    await expect(
      exportPeriodDeclaration(deps, COMPANY, { ...request, periodKey: '2026-Q1' }),
    ).rejects.toThrow(/not a valid month period key/);
  });

  it('refuses a channel the obligation does not have', async () => {
    const { deps } = harness();
    await expect(exportPeriodDeclaration(deps, COMPANY, { ...request, channelId: 'other' })).rejects.toThrow(
      /not an export channel/,
    );
  });
});

describe('markPeriodFiled', () => {
  it('refuses a period that was never exported', async () => {
    const { deps } = harness();
    await expect(markPeriodFiled(deps, COMPANY, request)).rejects.toBeInstanceOf(PeriodNotExportedError);
  });

  it('refuses when the documents changed since the export', async () => {
    const { deps, state } = harness();
    await exportPeriodDeclaration(deps, COMPANY, request);
    state.documents = [...state.documents, lateInvoice()];
    await expect(markPeriodFiled(deps, COMPANY, request)).rejects.toBeInstanceOf(
      PeriodChangedSinceExportError,
    );
  });

  it('is idempotent on a period already filed', async () => {
    const { deps, records } = harness();
    await exportPeriodDeclaration(deps, COMPANY, request);
    const filed = await markPeriodFiled(deps, COMPANY, request);
    const again = await markPeriodFiled(deps, COMPANY, request);
    expect(again).toBe(filed);
    expect(records).toHaveLength(1);
    expect(filed.filedAt).toEqual(new Date('2026-04-12T09:00:00Z'));
  });
});

describe('listPeriodDeclarations, one spec per status', () => {
  it('is due while the due date has not passed', async () => {
    const { deps } = harness('2026-04-10');
    expect(await statusOf(deps)).toBe('due');
  });

  it('is overdue once the due date has passed without an export', async () => {
    const { deps } = harness('2026-04-26');
    expect(await statusOf(deps)).toBe('overdue');
  });

  it('is exported after an export', async () => {
    const { deps } = harness();
    await exportPeriodDeclaration(deps, COMPANY, request);
    expect(await statusOf(deps)).toBe('exported');
  });

  it('is changed when a document is issued into the month after the export', async () => {
    const { deps, state } = harness();
    await exportPeriodDeclaration(deps, COMPANY, request);
    state.documents = [...state.documents, lateInvoice()];
    expect(await statusOf(deps)).toBe('changed');
  });

  it('is filed after marking the export as filed', async () => {
    const { deps } = harness();
    await exportPeriodDeclaration(deps, COMPANY, request);
    await markPeriodFiled(deps, COMPANY, request);
    expect(await statusOf(deps)).toBe('filed');
  });

  it('lists the due date, the document count and the format ids, newest period first, skipping empty periods', async () => {
    const { deps } = harness('2026-04-10');
    const entries = await listPeriodDeclarations(deps, COMPANY);
    expect(entries).toEqual([
      expect.objectContaining({
        obligationId: 'fixture:summary',
        periodKey: PERIOD,
        start: '2026-03-01',
        end: '2026-03-31',
        dueDate: '2026-04-25',
        documentCount: 3,
        version: null,
        currency: 'EUR',
        formatIds: ['generic-csv'],
        undetermined: [],
      }),
    ]);
  });

  it('shows the documents that cannot be counted, with their reason', async () => {
    const { deps, state } = harness();
    state.documents = [{ ...monthDocuments()[1], currency: 'USD' }];
    const [entry] = await listPeriodDeclarations(deps, COMPANY);
    expect(entry.undetermined[0].reason).toMatch(/no conversion is stored/);
  });
});
