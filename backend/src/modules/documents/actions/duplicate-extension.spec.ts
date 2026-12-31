import { afterEach, beforeEach, vi, type Mock } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { ActionExtensionRegistry } from './action-extensions';
import { ActionRegistry } from './action-registry';
import { applyDateRecalc, registerDuplicateExtension } from './duplicate-extension';
import { buildActionExtensionRegistry } from './native-extensions';
import * as persistence from '../persistence';
import prisma from '@/prisma/prisma.service';

vi.mock('../persistence');
vi.mock('@/prisma/prisma.service', () => ({ default: { client: { findFirst: vi.fn() } } }));
vi.mock('@/modules/company/payment-terms/load-payment-terms', () => ({
  defaultInvoiceDueDate: vi.fn(async () => undefined),
}));

/** Occurrences below run on their own scheduled day unless a test says otherwise. */
const SCHEDULED_DAY = new Date('2026-02-15T08:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: SCHEDULED_DAY });
});
afterEach(() => {
  vi.useRealTimers();
});

const SOURCE = {
  id: 'doc-1',
  typeId: 'invoice',
  status: 'draft',
  data: { issueDate: '2026-01-15T00:00:00.000Z', dueDate: '2026-01-30T00:00:00.000Z', client: 'c1' },
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('applyDateRecalc', () => {
  it('overrides the anchor field and shifts every dependent field by the SAME delta the source had', () => {
    const source = {
      issueDate: '2026-01-15T00:00:00.000Z',
      dueDate: '2026-01-30T00:00:00.000Z', // 15 days after issueDate on the source
      client: 'client-1',
    };

    const result = applyDateRecalc(source, '2026-02-15T00:00:00.000Z', {
      anchorField: 'issueDate',
      dependentFields: ['dueDate'],
    });

    expect(result.issueDate).toBe('2026-02-15');
    // 15 days after 15 Feb 2026 is 2 Mar 2026 — the delta survives a month-length change, exactly
    // the reason this is millisecond arithmetic and never "add 15 to the day-of-month".
    expect(result.dueDate).toBe('2026-03-02');
    expect(result.client).toBe('client-1'); // untouched fields pass through verbatim
  });

  it('writes calendar dates from the timestamp the schedule sweep passes, keeping a date-only source', () => {
    const source = { issueDate: '2026-12-10', dueDate: '2026-12-24' };
    const result = applyDateRecalc(source, '2026-10-31T00:00:00.000Z', {
      anchorField: 'issueDate',
      dependentFields: ['dueDate'],
    });
    expect(result).toEqual({ issueDate: '2026-10-31', dueDate: '2026-11-14' });
  });

  it('counts whole days when the source issueDate carries a time of day and the dueDate does not', () => {
    const source = { issueDate: '2026-12-22T14:32:00.000Z', dueDate: '2027-01-21' };
    const result = applyDateRecalc(source, '2027-01-31T00:00:00.000Z', {
      anchorField: 'issueDate',
      dependentFields: ['dueDate'],
    });
    expect(result).toEqual({ issueDate: '2027-01-31', dueDate: '2027-03-02' });
  });

  it('never mutates the source object', () => {
    const source = { issueDate: '2026-01-15T00:00:00.000Z', dueDate: '2026-01-30T00:00:00.000Z' };
    const frozen = { ...source };
    applyDateRecalc(source, '2026-02-15T00:00:00.000Z', {
      anchorField: 'issueDate',
      dependentFields: ['dueDate'],
    });
    expect(source).toEqual(frozen);
  });

  it('leaves a dependent field alone when the source never set it (e.g. an optional dueDate)', () => {
    const source = { issueDate: '2026-01-15T00:00:00.000Z' };
    const result = applyDateRecalc(source, '2026-02-15T00:00:00.000Z', {
      anchorField: 'issueDate',
      dependentFields: ['dueDate'],
    });
    expect(result.issueDate).toBe('2026-02-15');
    expect(result.dueDate).toBeUndefined();
  });

  it('degrades to a verbatim copy when the source has no usable anchor date at all', () => {
    const source = { issueDate: 'not-a-date', dueDate: '2026-01-30T00:00:00.000Z' };
    const result = applyDateRecalc(source, '2026-02-15T00:00:00.000Z', {
      anchorField: 'issueDate',
      dependentFields: ['dueDate'],
    });
    expect(result).toEqual(source);
  });

  it('only overrides the anchor field when dependentFields is absent', () => {
    const source = { issueDate: '2026-01-15T00:00:00.000Z', notes: 'kept' };
    const result = applyDateRecalc(source, '2026-02-15T00:00:00.000Z', { anchorField: 'issueDate' });
    expect(result).toEqual({ issueDate: '2026-02-15', notes: 'kept' });
  });
});

describe('registerDuplicateExtension — the handler', () => {
  afterEach(() => vi.resetAllMocks());

  it('with no occurrenceDate/thenSend params at all, clones the source data VERBATIM (the plain manual button)', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(SOURCE);
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...SOURCE, id: 'doc-2' });

    const extensions = new ActionExtensionRegistry();
    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', extensions, actions, {
      dateRecalc: { anchorField: 'issueDate', dependentFields: ['dueDate'] },
    });

    const handler = actions.resolve('invoice', 'duplicate')!;
    await handler({ companyId: 'company-1', typeId: 'invoice', documentId: 'doc-1', data: {}, params: {} });

    expect(persistence.upsertDocument).toHaveBeenCalledWith(
      'company-1',
      'invoice',
      undefined,
      'draft',
      SOURCE.data,
    );
  });

  it('with an occurrenceDate param and a registered dateRecalc, recomputes the anchor + dependent fields', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(SOURCE);
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...SOURCE, id: 'doc-2' });

    const extensions = new ActionExtensionRegistry();
    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', extensions, actions, {
      dateRecalc: { anchorField: 'issueDate', dependentFields: ['dueDate'] },
    });

    const handler = actions.resolve('invoice', 'duplicate')!;
    await handler({
      companyId: 'company-1',
      typeId: 'invoice',
      documentId: 'doc-1',
      data: {},
      params: { occurrenceDate: '2026-02-15T00:00:00.000Z' },
    });

    expect(persistence.upsertDocument).toHaveBeenCalledWith('company-1', 'invoice', undefined, 'draft', {
      issueDate: '2026-02-15',
      dueDate: '2026-03-02',
      client: 'c1',
    });
  });

  it.each([
    ['a manual copy', {}],
    ['a scheduled occurrence', { occurrenceDate: '2026-02-15T00:00:00.000Z' }],
  ])('refuses %s for a deleted client', async (_label, params) => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(SOURCE);
    (persistence.upsertDocument as Mock).mockClear();
    (prisma.client.findFirst as Mock).mockResolvedValueOnce({ id: 'c1' });

    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', new ActionExtensionRegistry(), actions);

    await expect(
      actions.resolve('invoice', 'duplicate')!({
        companyId: 'company-1',
        typeId: 'invoice',
        documentId: 'doc-1',
        data: {},
        params,
      }),
    ).rejects.toThrow(ConflictException);
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });

  it('an occurrence does not keep the service dates of the source lines', async () => {
    const lines = [{ description: 'Work', date: '2026-01-15' }, { description: 'Fee' }];
    (persistence.findOwnedDocument as Mock).mockResolvedValue({
      ...SOURCE,
      data: { ...SOURCE.data, lines },
    });
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...SOURCE, id: 'doc-2' });

    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', new ActionExtensionRegistry(), actions, {
      dateRecalc: { anchorField: 'issueDate', clearedLineFields: ['date'] },
    });

    await actions.resolve('invoice', 'duplicate')!({
      companyId: 'company-1',
      typeId: 'invoice',
      documentId: 'doc-1',
      data: {},
      params: { occurrenceDate: '2026-02-15T00:00:00.000Z' },
    });

    const cloned = (persistence.upsertDocument as Mock).mock.calls[0][4];
    expect(cloned.lines).toStrictEqual([{ description: 'Work' }, { description: 'Fee' }]);
  });

  it('a late occurrence is dated the day it is created and keeps the missed date on its lines', async () => {
    vi.setSystemTime(new Date('2026-06-20T09:00:00.000Z'));
    (persistence.findOwnedDocument as Mock).mockResolvedValue({
      ...SOURCE,
      data: { ...SOURCE.data, lines: [{ description: 'Work', date: '2026-01-15' }, { description: 'Fee' }] },
    });
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...SOURCE, id: 'doc-2' });

    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', new ActionExtensionRegistry(), actions, {
      dateRecalc: {
        anchorField: 'issueDate',
        dependentFields: ['dueDate'],
        clearedLineFields: ['date'],
        missedDateLineField: 'date',
      },
    });

    await actions.resolve('invoice', 'duplicate')!({
      companyId: 'company-1',
      typeId: 'invoice',
      documentId: 'doc-1',
      data: {},
      params: { occurrenceDate: '2026-02-15T00:00:00.000Z' },
    });

    const cloned = (persistence.upsertDocument as Mock).mock.calls.at(-1)![4];
    expect(cloned.issueDate).toBe('2026-06-20');
    expect(cloned.dueDate).toBe('2026-07-05');
    expect(cloned.lines).toStrictEqual([
      { description: 'Work', date: '2026-02-15' },
      { description: 'Fee', date: '2026-02-15' },
    ]);
  });

  it('an occurrenceDate param is a no-op when the type was registered with NO dateRecalc', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(SOURCE);
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...SOURCE, id: 'doc-2' });

    const extensions = new ActionExtensionRegistry();
    const actions = new ActionRegistry();
    registerDuplicateExtension('quote', extensions, actions);

    const handler = actions.resolve('quote', 'duplicate')!;
    await handler({
      companyId: 'company-1',
      typeId: 'quote',
      documentId: 'doc-1',
      data: {},
      params: { occurrenceDate: '2026-02-15T00:00:00.000Z' },
    });

    expect(persistence.upsertDocument).toHaveBeenCalledWith(
      'company-1',
      'quote',
      undefined,
      'draft',
      SOURCE.data,
    );
  });

  describe('an invoice raised from a quote', () => {
    const DEPOSIT = {
      ...SOURCE,
      data: { ...SOURCE.data, depositPercent: 30, origin: { entity: 'quote', id: 'quote-1' } },
    };

    async function duplicate(source: typeof SOURCE, params: Record<string, unknown>) {
      (persistence.findOwnedDocument as Mock).mockResolvedValue(source);
      (persistence.upsertDocument as Mock).mockResolvedValue({ ...source, id: 'doc-2' });
      const actions = new ActionRegistry();
      buildActionExtensionRegistry(actions);
      await actions.resolve('invoice', 'duplicate')!({
        companyId: 'company-1',
        typeId: 'invoice',
        documentId: 'doc-1',
        data: {},
        params,
      });
      return (persistence.upsertDocument as Mock).mock.calls[0][4] as Record<string, unknown>;
    }

    it.each([
      ['a manual copy', {}],
      ['a scheduled occurrence', { occurrenceDate: '2026-02-15T00:00:00.000Z' }],
    ])('%s keeps neither the deposit marker nor the quote link', async (_label, params) => {
      const copy = await duplicate(DEPOSIT, params);

      expect(copy).not.toHaveProperty('depositPercent');
      expect(copy).not.toHaveProperty('origin');
      expect(copy.client).toBe('c1');
    });

    it('keeps an origin that is another invoice', async () => {
      const origin = { entity: 'invoice', id: 'invoice-0' };

      const copy = await duplicate({ ...SOURCE, data: { ...SOURCE.data, origin } } as typeof SOURCE, {});

      expect(copy.origin).toEqual(origin);
    });
  });

  // "thenSend" is NOT interpreted here at all — see this file's own header ("Why 'then send' does
  // NOT live here") for the real bug that shipped when it was: chaining "send" from INSIDE this
  // handler, when this handler is itself already running inside a queue job (a scheduled
  // occurrence), collides with "send"'s own two-phase re-enqueue and wedges the new document at
  // "sending" forever. The chaining now lives in schedule-sweep-runner.ts's `runOccurrence`
  // instead, called SYNCHRONOUSLY, outside any job context — see that file's own tests.
  it('an unknown param (e.g. thenSend) is silently ignored — this handler only ever produces a fresh draft', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(SOURCE);
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...SOURCE, id: 'doc-2' });

    const extensions = new ActionExtensionRegistry();
    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', extensions, actions, {
      dateRecalc: { anchorField: 'issueDate', dependentFields: ['dueDate'] },
    });

    const handler = actions.resolve('invoice', 'duplicate')!;
    const result = await handler({
      companyId: 'company-1',
      typeId: 'invoice',
      documentId: 'doc-1',
      data: {},
      params: { thenSend: true },
    });

    expect(result.changed).toBe(true);
    expect(persistence.upsertDocument).toHaveBeenCalledWith(
      'company-1',
      'invoice',
      undefined,
      'draft',
      SOURCE.data,
    );
  });

  it('copies a cancelled document by hand but refuses a scheduled occurrence of it', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue({ ...SOURCE, status: 'cancelled' });
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...SOURCE, id: 'doc-2' });

    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', new ActionExtensionRegistry(), actions);
    const handler = actions.resolve('invoice', 'duplicate')!;
    const input = { companyId: 'company-1', typeId: 'invoice', documentId: 'doc-1', data: {} };

    await expect(
      handler({ ...input, params: { occurrenceDate: '2026-02-15T00:00:00.000Z' } }),
    ).rejects.toThrow(ConflictException);
    expect(persistence.upsertDocument).not.toHaveBeenCalled();

    await expect(handler({ ...input, params: {} })).resolves.toMatchObject({ changed: true });
  });
});

describe('duplicating a quote, as natively registered', () => {
  const QUOTE = {
    ...SOURCE,
    typeId: 'quote',
    data: {
      client: 'client-1',
      currency: 'EUR',
      issueDate: '2026-01-15',
      dueDate: '2026-02-14',
      lines: [{ description: 'Work', date: '2026-01-10' }],
    },
  };

  async function duplicate(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(QUOTE);
    (persistence.upsertDocument as Mock).mockResolvedValue({ ...QUOTE, id: 'doc-2' });
    const actions = new ActionRegistry();
    buildActionExtensionRegistry(actions);
    await actions.resolve('quote', 'duplicate')!({
      companyId: 'company-1',
      typeId: 'quote',
      documentId: 'doc-1',
      data: {},
      params,
    });
    return (persistence.upsertDocument as Mock).mock.calls.at(-1)![4];
  }

  it('dates an occurrence the day it is created and drops the work dates of the source', async () => {
    const data = await duplicate({ occurrenceDate: '2026-02-15T00:00:00.000Z' });

    expect(data.issueDate).toBe('2026-02-15');
    expect(data.dueDate).toBe('2026-03-17');
    expect(data.lines).toStrictEqual([{ description: 'Work' }]);
  });

  it('keeps the missed date on the lines of a late occurrence', async () => {
    const data = await duplicate({ occurrenceDate: '2026-02-01T00:00:00.000Z' });

    expect(data.issueDate).toBe('2026-02-15');
    expect(data.lines).toStrictEqual([{ description: 'Work', date: '2026-02-01' }]);
  });

  it('dates a manual copy today and keeps the same validity period', async () => {
    const data = await duplicate({});

    expect(data.issueDate).toBe('2026-02-15');
    expect(data.dueDate).toBe('2026-03-17');
  });
});

describe('native "duplicate" availability', () => {
  const extensions = buildActionExtensionRegistry(new ActionRegistry());
  const statusesOf = (typeId: string) =>
    extensions.listFor(typeId).find((action) => action.id === 'duplicate')?.availableWhen;

  it('offers it on every issued or finished invoice and quote status', () => {
    expect(statusesOf('invoice')).toEqual(['draft', 'validated', 'sent', 'send_failed', 'cancelled']);
    expect(statusesOf('quote')).toEqual(['draft', 'sent', 'send_failed', 'signed', 'accepted', 'refused']);
  });
});

describe('the manual duplicate action', () => {
  it.each(['quote', 'invoice'])('asks the user nothing on a %s', (typeId) => {
    const registry = buildActionExtensionRegistry(new ActionRegistry());
    const duplicate = registry.listFor(typeId).find((action) => action.id === 'duplicate');

    expect(duplicate).toBeDefined();
    expect(duplicate?.params).toBeUndefined();
  });
});

describe('duplicating a document in a currency that is not in force', () => {
  afterEach(() => vi.resetAllMocks());

  it.each([
    ['by hand', {}],
    ['as a scheduled occurrence', { occurrenceDate: '2026-02-15T00:00:00.000Z' }],
  ])('writes no draft %s', async (_label, params) => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue({
      id: 'doc-1',
      typeId: 'invoice',
      status: 'sent',
      data: { issueDate: '2026-01-15', currency: 'HRK' },
    });
    const actions = new ActionRegistry();
    registerDuplicateExtension('invoice', new ActionExtensionRegistry(), actions, {
      dateRecalc: { anchorField: 'issueDate' },
    });
    const handler = actions.resolve('invoice', 'duplicate')!;

    await expect(
      handler({ companyId: 'company-1', typeId: 'invoice', documentId: 'doc-1', data: {}, params }),
    ).rejects.toThrow('"HRK" is not a currency in force');
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });
});
