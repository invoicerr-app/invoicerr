/**
 * `ReportingRunner` in isolation — persistence (`../persistence`'s own `findOwnedDocument`,
 * `../conformity/authority-events.persistence`) and Prisma itself are mocked wholesale, the same
 * "pure core, thin persistence shell, mock the shell" discipline
 * `conformity/conformity-sweep-runner.spec.ts` already holds for its own sibling runner. The real
 * Postgres/Redis proof (a genuine job traversing the queue) is
 * `queue/__tests__/document-report-queue.redis.spec.ts`'s job.
 */
import { vi, type Mock } from 'vitest';

import { Logger } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';

import {
  createAuthorityEvents,
  hasDeclarationResult,
  isMarkedDone,
  journalSyntheticEvent,
  listAuthorityEvents,
} from '../conformity/authority-events.persistence';
import { ChannelNotConnectedError } from '../conformity/authority-status-poller';
import * as persistence from '../persistence';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { DocumentTypeRegistry } from '../descriptors/type-registry';
import { DeclarationProvider, DeclarationResult } from './declaration-provider';
import { DeclarationProviderRegistry } from './declaration-provider';
import { DocumentEventsPublisher } from '../queue/document-events-publisher';
import { REPORT_BLOCKED_STATUS_CODE, REPORT_FAILED_STATUS_CODE, ReportJobData } from './report-job';
import {
  declarationReferenceKindOf,
  InvalidDeclarationResultError,
  ReportingRunner,
} from './reporting-runner';
import { UndeclarableDocumentError } from './build-declared-invoice';
import { loadDeclarationOperation } from './operation-context';

vi.mock('../persistence');
vi.mock('../conformity/authority-events.persistence');
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    company: { findUniqueOrThrow: vi.fn() },
    client: { findFirstOrThrow: vi.fn() },
    documentPayment: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
  },
}));
vi.mock('./operation-context', async (importOriginal) => {
  const original = await importOriginal<typeof import('./operation-context')>();
  return { ...original, loadDeclarationOperation: vi.fn(original.loadDeclarationOperation) };
});

const mockedFindOwnedDocument = persistence.findOwnedDocument as Mock;
const mockedCreateAuthorityEvents = createAuthorityEvents as Mock;
const mockedJournalSynthetic = journalSyntheticEvent as Mock;
const mockedHasDeclarationResult = hasDeclarationResult as Mock;
(listAuthorityEvents as Mock).mockResolvedValue([]);
const mockedPrisma = prisma as unknown as {
  company: { findUniqueOrThrow: Mock };
  client: { findFirstOrThrow: Mock };
  documentPayment: { findFirst: Mock; findMany: Mock };
};
const mockedLoadOperation = loadDeclarationOperation as Mock;

const JOB_DATA: ReportJobData = {
  companyId: 'company-1',
  documentId: 'doc-1',
  typeId: 'invoice',
  providerId: 'nav',
};

const FIXTURE_DOCUMENT = {
  id: 'doc-1',
  typeId: 'invoice',
  status: 'sent',
  displayNumber: 'INV-2026-0001',
  data: {
    issueDate: '2026-09-02T00:00:00.000Z',
    currency: 'HUF',
    client: 'client-1',
    lines: [{ description: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, vatRate: 27 }],
  },
};

const FIXTURE_COMPANY = {
  id: 'company-1',
  name: 'Acme Kft.',
  address: 'Fő utca 1',
  addressLine2: null,
  city: 'Budapest',
  postalCode: '1011',
  country: 'Hungary',
  email: 'billing@acme.hu',
  phone: '+3611234567',
  iban: null,
  partyIdentifiers: [{ scheme: 'VAT', value: 'HU12345678' }],
};

const FIXTURE_CLIENT = {
  id: 'client-1',
  name: 'Buyer Kft.',
  contactFirstname: null,
  contactLastname: null,
  contactEmail: null,
  contactPhone: null,
  address: 'Kossuth tér 2',
  addressLine2: null,
  city: 'Budapest',
  postalCode: '1055',
  country: 'Hungary',
  partyIdentifiers: [{ scheme: 'VAT', value: 'HU87654321' }],
};

function buildRegistry(provider?: DeclarationProvider): DeclarationProviderRegistry {
  const registry = new DeclarationProviderRegistry();
  if (provider) registry.register(provider);
  return registry;
}

function buildRunner(
  provider?: DeclarationProvider,
  events?: { publish: Mock },
  webhooks?: { dispatch: Mock },
): ReportingRunner {
  const typeRegistry = new DocumentTypeRegistry();
  typeRegistry.register(buildInvoiceDescriptor());
  return new ReportingRunner(
    buildRegistry(provider),
    typeRegistry,
    events as unknown as DocumentEventsPublisher,
    webhooks,
  );
}

const SUCCESS_RESULT: DeclarationResult = {
  statusCode: 'DONE',
  observedAt: new Date('2026-09-02T10:00:00Z'),
  rawPayload: { transactionId: 'TXN123456' },
  authorityId: 'TXN123456',
};

describe('ReportingRunner.runReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFindOwnedDocument.mockResolvedValue(FIXTURE_DOCUMENT);
    mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
    mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    mockedJournalSynthetic.mockResolvedValue(1);
  });
  // `clearAllMocks` keeps implementations: a "declared" answer must not leak into later describes.
  afterEach(() => mockedHasDeclarationResult.mockReset());

  it('no provider registered for this providerId: nothing journaled, document never even read', async () => {
    const runner = buildRunner(undefined);
    const result = await runner.runReport(JOB_DATA);
    expect(result).toEqual({ journaled: 0 });
    expect(mockedFindOwnedDocument).not.toHaveBeenCalled();
  });

  it('a second failure after a retry is journaled under the retry’s own attempt', async () => {
    const declare = vi.fn().mockRejectedValue(new ChannelNotConnectedError('nav'));
    const runner = buildRunner({ providerId: 'nav', declare });

    await runner.runReport({ ...JOB_DATA, attempt: 2 });

    expect(mockedJournalSynthetic.mock.calls[0].at(-1)).toEqual({ attempt: 2 });
  });

  it('a declaration marked as done is never sent by a later job', async () => {
    vi.mocked(isMarkedDone).mockResolvedValueOnce(true);
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare });

    expect(await runner.runReport(JOB_DATA)).toEqual({ journaled: 0 });
    expect(declare).not.toHaveBeenCalled();
  });

  it('a real success journals the declaration event, carrying the authority result verbatim', async () => {
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare });

    const result = await runner.runReport(JOB_DATA);

    expect(result).toEqual({ journaled: 1 });
    expect(declare).toHaveBeenCalledTimes(1);
    expect(declare.mock.calls[0][0]).toBe('company-1');
    const declaredInvoice = declare.mock.calls[0][1];
    expect(declaredInvoice.documentId).toBe('doc-1');
    expect(declaredInvoice.number).toBe('INV-2026-0001');
    expect(declaredInvoice.seller.vatNumber).toBe('HU12345678');
    expect(declaredInvoice.buyer.vatNumber).toBe('HU87654321');
    expect(mockedCreateAuthorityEvents).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'nav',
      [SUCCESS_RESULT],
      '',
    );
    expect(mockedJournalSynthetic).not.toHaveBeenCalled();
  });

  // Issue #768: validate then send fires the same "issued" obligation twice. The second job finds the
  // first declaration's result in the journal and declares nothing, long after BullMQ forgot the first.
  it('a document already declared to this provider is never declared again', async () => {
    mockedHasDeclarationResult.mockResolvedValue(true);
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare });

    expect(await runner.runReport(JOB_DATA)).toEqual({ journaled: 0 });
    expect(mockedHasDeclarationResult).toHaveBeenCalledWith('company-1', 'doc-1', 'nav');
    expect(declare).not.toHaveBeenCalled();
    expect(mockedFindOwnedDocument).not.toHaveBeenCalled();
  });

  it('a payment job is never skipped by the invoice declaration already journaled', async () => {
    mockedHasDeclarationResult.mockResolvedValue(true);
    const declarePayment = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn(), declarePayment });

    await runner.runReport({ ...JOB_DATA, paymentId: 'pay-1' }).catch(() => undefined);

    expect(mockedHasDeclarationResult).not.toHaveBeenCalled();
  });

  // Credentials absent → `report:blocked`, journaled, NEVER a crash.
  it("declares the buyer's VAT number frozen at numbering, not the client's current one", async () => {
    mockedFindOwnedDocument.mockResolvedValue({
      ...FIXTURE_DOCUMENT,
      buyerIdentifiers: [
        {
          scheme: 'VAT',
          value: 'HU11111111',
          validationStatus: 'VALID',
          validatedAt: null,
          validationSource: null,
        },
      ],
    });
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare });

    await runner.runReport(JOB_DATA);

    expect(declare.mock.calls[0][1].buyer.vatNumber).toBe('HU11111111');
  });

  it('missing credentials (ChannelNotConnectedError): journals report:blocked, never calls createAuthorityEvents', async () => {
    const declare = vi.fn().mockRejectedValue(new ChannelNotConnectedError('nav'));
    const runner = buildRunner({ providerId: 'nav', declare });

    const result = await runner.runReport(JOB_DATA);

    expect(result).toEqual({ journaled: 1 });
    expect(mockedJournalSynthetic).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'nav',
      REPORT_BLOCKED_STATUS_CODE,
      expect.any(String),
      undefined,
      '',
    );
    expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
  });

  // THE MUTATION TARGET: an unexpected declaration failure that got silently swallowed (instead of
  // propagating) would let this test's own `await expect(...).rejects` fail — BullMQ's own
  // attempts/backoff is what actually retries a report job, and it can only do that if this method
  // still throws.
  it('a genuine, unexpected failure (not "not connected") PROPAGATES — never swallowed here', async () => {
    const declare = vi.fn().mockRejectedValue(new Error('NAV HTTP 500'));
    const runner = buildRunner({ providerId: 'nav', declare });

    await expect(runner.runReport(JOB_DATA)).rejects.toThrow('NAV HTTP 500');
    expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
    expect(mockedJournalSynthetic).not.toHaveBeenCalled();
  });

  // Issue #497: the last `?? 'DRAFT'` fallback. A document with no number must never reach a provider
  // with the literal "DRAFT" (or anything else) standing in for its number: the runner fails, loudly,
  // before `declare` is ever called, and nothing is journaled as a declaration.
  it.each([
    ['null', null],
    ['empty', ''],
    ['blank', '   '],
  ])(
    'a document with a %s displayNumber is never declared: UndeclarableDocumentError, provider never called',
    async (_label, displayNumber) => {
      mockedFindOwnedDocument.mockResolvedValue({ ...FIXTURE_DOCUMENT, displayNumber });
      const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
      const runner = buildRunner({ providerId: 'nav', declare });

      const attempt = runner.runReport(JOB_DATA);
      await expect(attempt).rejects.toThrow(UndeclarableDocumentError);
      await expect(runner.runReport(JOB_DATA)).rejects.toThrow(
        /Refusing to declare invoice doc-1: it has no number/,
      );
      expect(declare).not.toHaveBeenCalled();
      expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
    },
  );

  // ⚖ "MARK/transactionId not empty" — the hard contract this whole mechanism refuses to relax.
  it('a provider returning an empty authorityId is REFUSED — never journaled as a success', async () => {
    const declare = vi.fn().mockResolvedValue({ ...SUCCESS_RESULT, authorityId: '' });
    const runner = buildRunner({ providerId: 'nav', declare });

    await expect(runner.runReport(JOB_DATA)).rejects.toThrow(InvalidDeclarationResultError);
    expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
  });

  it('a provider naming a reference kind no code knows is REFUSED, never journaled with a guessed origin', async () => {
    const declare = vi.fn().mockResolvedValue({ ...SUCCESS_RESULT, referenceKind: 'minted-somewhere' });
    const runner = buildRunner({ providerId: 'nav', declare });

    await expect(runner.runReport(JOB_DATA)).rejects.toThrow(/reference kind "minted-somewhere"/);
    expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
  });

  it('a provider naming no reference kind still declares: its reference is the authority own (the historical contract)', async () => {
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare });

    await runner.runReport(JOB_DATA);

    expect(declarationReferenceKindOf(SUCCESS_RESULT)).toBe('authority');
    expect(mockedCreateAuthorityEvents).toHaveBeenCalledTimes(1);
  });

  it('a provider returning an empty statusCode is REFUSED the same way', async () => {
    const declare = vi.fn().mockResolvedValue({ ...SUCCESS_RESULT, statusCode: '' });
    const runner = buildRunner({ providerId: 'nav', declare });

    await expect(runner.runReport(JOB_DATA)).rejects.toThrow(InvalidDeclarationResultError);
    expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
  });

  // Dedup — re-running the SAME successful declaration journals it through the SAME persistence call
  // a second time; `DocumentAuthorityEvent`'s own `@@unique([documentId, providerId, statusCode])`
  // (proven directly in `conformity/authority-events.persistence.spec.ts` and the real-Redis
  // integration spec) is what turns the SECOND call into zero newly-created rows — this test proves
  // the RUNNER faithfully reports back whatever the persistence layer says, never inventing its own
  // "already done" shortcut that could itself drift from the real dedup mechanism.
  it("re-running the same successful declaration reflects the persistence layer's own dedup (1, then 0)", async () => {
    mockedCreateAuthorityEvents.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare });

    const first = await runner.runReport(JOB_DATA);
    const second = await runner.runReport(JOB_DATA);

    expect(first).toEqual({ journaled: 1 });
    expect(second).toEqual({ journaled: 0 });
    expect(mockedCreateAuthorityEvents).toHaveBeenCalledTimes(2);
  });
});

describe('ReportingRunner.recordTerminalFailure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedJournalSynthetic.mockResolvedValue(1);
  });

  it("journals report:failed with the failure's own message", async () => {
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn() });
    await runner.recordTerminalFailure(JOB_DATA, new Error('every retry exhausted'));

    expect(mockedJournalSynthetic).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'nav',
      REPORT_FAILED_STATUS_CODE,
      'every retry exhausted',
      undefined,
      '',
    );
  });

  it('journals report:failed under the payment id for a payment declaration', async () => {
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn() });
    await runner.recordTerminalFailure({ ...JOB_DATA, paymentId: 'payment-2' }, new Error('exhausted'));

    expect(mockedJournalSynthetic).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'nav',
      REPORT_FAILED_STATUS_CODE,
      'exhausted',
      undefined,
      'payment-2',
    );
  });

  // Belt and suspenders — never crashes the worker process even when its OWN compensating write
  // fails, the identical discipline `archive/archive-on-send.ts`'s own compensating write already
  // holds.
  it('never throws even when the journal write itself fails', async () => {
    mockedJournalSynthetic.mockRejectedValue(new Error('DB unreachable'));
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn() });

    await expect(runner.recordTerminalFailure(JOB_DATA, new Error('original'))).resolves.toBeUndefined();
  });
});

// The worker→API SSE bridge. `events` is OPTIONAL (see
// `ReportingRunner`'s own constructor header) — every test ABOVE this block builds the runner without
// one and must keep passing unchanged; these are the DEDICATED tests for the publish behavior:
// publish only on a GENUINELY NEW journal row, never on a dedup no-op.
describe('ReportingRunner — events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFindOwnedDocument.mockResolvedValue(FIXTURE_DOCUMENT);
    mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
    mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
  });

  it('runReport: publishes an authority-event nudge on a genuine, newly-journaled success', async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    const events = { publish: vi.fn().mockResolvedValue(undefined) };
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare }, events);

    await runner.runReport(JOB_DATA);

    expect(events.publish).toHaveBeenCalledWith('company-1', {
      documentId: 'doc-1',
      typeId: 'invoice',
      kind: 'authority-event',
    });
  });

  it("runReport: never publishes when the persistence layer's own dedup journaled nothing new", async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(0);
    const events = { publish: vi.fn() };
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare }, events);

    await runner.runReport(JOB_DATA);

    expect(events.publish).not.toHaveBeenCalled();
  });

  it('runReport: publishes on a NEWLY-journaled report:blocked verdict too', async () => {
    mockedJournalSynthetic.mockResolvedValue(1);
    const events = { publish: vi.fn().mockResolvedValue(undefined) };
    const declare = vi.fn().mockRejectedValue(new ChannelNotConnectedError('nav'));
    const runner = buildRunner({ providerId: 'nav', declare }, events);

    await runner.runReport(JOB_DATA);

    expect(events.publish).toHaveBeenCalledWith('company-1', {
      documentId: 'doc-1',
      typeId: 'invoice',
      kind: 'authority-event',
    });
  });

  it('runReport: never publishes when a genuine failure propagates — nothing was journaled', async () => {
    const events = { publish: vi.fn() };
    const declare = vi.fn().mockRejectedValue(new Error('NAV HTTP 500'));
    const runner = buildRunner({ providerId: 'nav', declare }, events);

    await expect(runner.runReport(JOB_DATA)).rejects.toThrow('NAV HTTP 500');

    expect(events.publish).not.toHaveBeenCalled();
  });

  it('recordTerminalFailure: publishes when report:failed is genuinely newly journaled', async () => {
    mockedJournalSynthetic.mockResolvedValue(1);
    const events = { publish: vi.fn().mockResolvedValue(undefined) };
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn() }, events);

    await runner.recordTerminalFailure(JOB_DATA, new Error('every retry exhausted'));

    expect(events.publish).toHaveBeenCalledWith('company-1', {
      documentId: 'doc-1',
      typeId: 'invoice',
      kind: 'authority-event',
    });
  });

  it('recordTerminalFailure: never publishes when the journal write itself fails', async () => {
    mockedJournalSynthetic.mockRejectedValue(new Error('DB unreachable'));
    const events = { publish: vi.fn() };
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn() }, events);

    await runner.recordTerminalFailure(JOB_DATA, new Error('original'));

    expect(events.publish).not.toHaveBeenCalled();
  });

  it('never touches events at all when absent — every pre-existing caller keeps working unchanged', async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare }); // no events
    await expect(runner.runReport(JOB_DATA)).resolves.toEqual({ journaled: 1 });
  });
});

// `DOCUMENT_AUTHORITY_EVENT`, dispatched via `dispatchDocumentAuthorityEventWebhook`
// (`queue/document-authority-webhook.ts`) at the SAME three "genuinely new row" gates `events` above
// already proves. `webhooks` is the runner's 4th constructor arg (see `ReportingRunner`'s own header
// on the manual-factory pitfall) — every test ABOVE this block omits it and
// must keep passing unchanged.
describe('ReportingRunner — webhooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFindOwnedDocument.mockResolvedValue(FIXTURE_DOCUMENT);
    mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
    mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
  });

  it('runReport: dispatches DOCUMENT_AUTHORITY_EVENT with providerId/statusCode on a genuine, newly-journaled success', async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    const webhooks = { dispatch: vi.fn().mockResolvedValue(undefined) };
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare }, undefined, webhooks);

    await runner.runReport(JOB_DATA);

    expect(webhooks.dispatch).toHaveBeenCalledTimes(1);
    expect(webhooks.dispatch).toHaveBeenCalledWith('DOCUMENT_AUTHORITY_EVENT', {
      documentId: 'doc-1',
      typeId: 'invoice',
      companyId: 'company-1',
      occurredAt: expect.any(String),
      document: FIXTURE_DOCUMENT,
      providerId: 'nav',
      statusCode: SUCCESS_RESULT.statusCode,
    });
  });

  it("runReport: never dispatches when the persistence layer's own dedup journaled nothing new", async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(0);
    const webhooks = { dispatch: vi.fn() };
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare }, undefined, webhooks);

    await runner.runReport(JOB_DATA);

    expect(webhooks.dispatch).not.toHaveBeenCalled();
  });

  it('recordTerminalFailure: dispatches DOCUMENT_AUTHORITY_EVENT (REPORT_FAILED_STATUS_CODE) when genuinely newly journaled', async () => {
    mockedJournalSynthetic.mockResolvedValue(1);
    const webhooks = { dispatch: vi.fn().mockResolvedValue(undefined) };
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn() }, undefined, webhooks);

    await runner.recordTerminalFailure(JOB_DATA, new Error('every retry exhausted'));

    expect(webhooks.dispatch).toHaveBeenCalledWith(
      'DOCUMENT_AUTHORITY_EVENT',
      expect.objectContaining({ providerId: 'nav', statusCode: REPORT_FAILED_STATUS_CODE }),
    );
  });

  // THE MUTATION TARGET: a dead webhook endpoint must never look like the
  // declaration itself failed.
  it('a dispatch failure NEVER propagates — runReport still resolves normally', async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    const webhooks = { dispatch: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) };
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare }, undefined, webhooks);

    await expect(runner.runReport(JOB_DATA)).resolves.toEqual({ journaled: 1 });
    expect(webhooks.dispatch).toHaveBeenCalledTimes(1);
  });

  it('never touches webhooks at all when absent — every pre-existing caller keeps working unchanged', async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare }); // no webhooks
    await expect(runner.runReport(JOB_DATA)).resolves.toEqual({ journaled: 1 });
  });
});

// Issue #501: a credit note is declared too. It owns no amounts and no client, so the runner prices
// it, and takes its buyer, from the invoice it corrects (`formats/credit-note-source.ts`), and hands
// the provider the corrected invoice's number. Its own number and ATCUD stay its own.
describe('ReportingRunner.runReport: credit notes and the ATCUD (issue #501)', () => {
  const INVOICE = {
    ...FIXTURE_DOCUMENT,
    id: 'inv-1',
    displayNumber: 'FT 2026/0001',
    atcud: 'ATCUD:FTCODE01-0001',
    data: {
      ...FIXTURE_DOCUMENT.data,
      issueDate: '2026-09-14T00:00:00.000Z',
      currency: 'EUR',
      lines: [
        {
          $rowId: 'row-a',
          description: 'Consultoria',
          quantity: 1,
          unit: 'day',
          unitPrice: 500,
          vatRate: 23,
        },
        { $rowId: 'row-b', description: 'Formacao', quantity: 2, unit: 'day', unitPrice: 300, vatRate: 23 },
      ],
    },
  };
  const CREDIT_NOTE = {
    id: 'cn-1',
    typeId: 'credit-note',
    status: 'sent',
    displayNumber: 'NC 2026/0001',
    atcud: 'ATCUD:NCCODE01-0001',
    data: { invoice: 'inv-1', correctedLines: ['row-b'], issueDate: '2026-09-20', currency: 'EUR' },
  };
  const CN_JOB: ReportJobData = {
    ...JOB_DATA,
    documentId: 'cn-1',
    typeId: 'credit-note',
    providerId: 'pt-at',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockedFindOwnedDocument.mockImplementation(async (_companyId: string, typeId: string, id: string) => {
      if (typeId === 'credit-note' && id === 'cn-1') return CREDIT_NOTE;
      if (typeId === 'invoice' && id === 'inv-1') return INVOICE;
      throw new Error(`unexpected document ${typeId}/${id}`);
    });
    mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
    mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
    mockedCreateAuthorityEvents.mockResolvedValue(1);
  });

  it('an invoice hands the provider its own frozen ATCUD', async () => {
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'pt-at', declare });

    await runner.runReport({ ...JOB_DATA, documentId: 'inv-1', providerId: 'pt-at' });

    const declared = declare.mock.calls[0][1];
    expect(declared.number).toBe('FT 2026/0001');
    expect(declared.atcud).toBe('ATCUD:FTCODE01-0001');
    expect(declared.correctedInvoice).toBeUndefined();
  });

  it("a credit note is declared with its own number and ATCUD, the corrected invoice, and that invoice's buyer and selected lines", async () => {
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'pt-at', declare });

    const result = await runner.runReport(CN_JOB);

    expect(result).toEqual({ journaled: 1 });
    const declared = declare.mock.calls[0][1];
    expect(declared).toEqual(
      expect.objectContaining({
        documentId: 'cn-1',
        typeId: 'credit-note',
        number: 'NC 2026/0001',
        atcud: 'ATCUD:NCCODE01-0001',
        issueDate: '2026-09-20',
        currency: 'EUR',
        correctedInvoice: { number: 'FT 2026/0001', issueDate: '2026-09-14' },
        netTotal: 600,
        vatTotal: 138,
        grossTotal: 738,
      }),
    );
    // Only the corrected line (row-b), priced by the invoice's own descriptor.
    expect(declared.lines).toHaveLength(1);
    expect(declared.lines[0]).toEqual(expect.objectContaining({ description: 'Formacao', netAmount: 600 }));
    // The buyer is the corrected invoice's client, scoped to the company.
    expect(mockedPrisma.client.findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'client-1', companyId: 'company-1' } }),
    );
    expect(declared.buyer.vatNumber).toBe('HU87654321');
    expect(mockedCreateAuthorityEvents).toHaveBeenCalledWith(
      'company-1',
      'cn-1',
      'pt-at',
      [SUCCESS_RESULT],
      '',
    );
  });

  it("a credit note declares the buyer's VAT number it froze at numbering, not the client's current one", async () => {
    const frozenCreditNote = {
      ...CREDIT_NOTE,
      buyerIdentifiers: [
        {
          scheme: 'VAT',
          value: 'HU11111111',
          validationStatus: null,
          validatedAt: null,
          validationSource: null,
        },
      ],
    };
    mockedFindOwnedDocument.mockImplementation(async (_companyId: string, typeId: string, id: string) => {
      if (typeId === 'credit-note' && id === 'cn-1') return frozenCreditNote;
      if (typeId === 'invoice' && id === 'inv-1') return INVOICE;
      throw new Error(`unexpected document ${typeId}/${id}`);
    });
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'pt-at', declare });

    await runner.runReport(CN_JOB);

    expect(declare.mock.calls[0][1].buyer.vatNumber).toBe('HU11111111');
  });

  it('a credit note that corrects no invoice is never declared: UndeclarableDocumentError, provider never called', async () => {
    mockedFindOwnedDocument.mockResolvedValue({
      ...CREDIT_NOTE,
      data: { issueDate: '2026-09-20', lines: [] },
    });
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'pt-at', declare });

    await expect(runner.runReport(CN_JOB)).rejects.toThrow(UndeclarableDocumentError);
    await expect(runner.runReport(CN_JOB)).rejects.toThrow(/credit note cn-1: it corrects no invoice/);
    expect(declare).not.toHaveBeenCalled();
    expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
  });

  it('a credit note whose corrected invoice has no number is never declared either', async () => {
    mockedFindOwnedDocument.mockImplementation(async (_companyId: string, typeId: string) =>
      typeId === 'credit-note' ? CREDIT_NOTE : { ...INVOICE, displayNumber: null },
    );
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'pt-at', declare });

    await expect(runner.runReport(CN_JOB)).rejects.toThrow(UndeclarableDocumentError);
    expect(declare).not.toHaveBeenCalled();
  });
});

describe('ReportingRunner.runReport: payment declarations', () => {
  const PAYMENT_JOB: ReportJobData = { ...JOB_DATA, paymentId: 'payment-1' };

  beforeEach(() => {
    vi.clearAllMocks();
    mockedFindOwnedDocument.mockResolvedValue(FIXTURE_DOCUMENT);
    mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
    mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
    mockedPrisma.documentPayment.findFirst.mockResolvedValue({
      id: 'payment-1',
      documentAmountMinor: 10000,
      paidAt: new Date('2026-09-10T00:00:00Z'),
      currency: 'HUF',
    });
    mockedLoadOperation.mockResolvedValue(undefined);
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    mockedJournalSynthetic.mockResolvedValue(1);
  });

  it('journals the payment declaration under its own payment id, not the invoice key', async () => {
    const declarePayment = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn(), declarePayment });

    expect(await runner.runReport(PAYMENT_JOB)).toEqual({ journaled: 1 });
    expect(declarePayment).toHaveBeenCalledTimes(1);
    expect(mockedCreateAuthorityEvents).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'nav',
      [SUCCESS_RESULT],
      'payment-1',
    );
  });

  it('a provider that cannot declare payments is journaled report:blocked under the payment id', async () => {
    const runner = buildRunner({ providerId: 'nav', declare: vi.fn() });

    expect(await runner.runReport(PAYMENT_JOB)).toEqual({ journaled: 1 });
    expect(mockedJournalSynthetic).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'nav',
      REPORT_BLOCKED_STATUS_CODE,
      expect.any(String),
      undefined,
      'payment-1',
    );
  });

  it('says so in a warning, not a success log, when the journal writes nothing', async () => {
    mockedCreateAuthorityEvents.mockResolvedValue(0);
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const runner = buildRunner({
      providerId: 'nav',
      declare: vi.fn(),
      declarePayment: vi.fn().mockResolvedValue(SUCCESS_RESULT),
    });

    expect(await runner.runReport(PAYMENT_JOB)).toEqual({ journaled: 0 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('NOT journaled'));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('journaled:'));
    warn.mockRestore();
    log.mockRestore();
  });
});

// Issue #761: CGI art. 290 leaves the operations exempt under art. 261 to 261 E outside French
// e-reporting. The rates are only known once the job prices the invoice, so the job is where an
// exempt invoice is dropped, and where an invoice mixing 0% and taxed lines is blocked, not guessed.
describe('ReportingRunner.runReport: French exempt operations', () => {
  const FR_JOB: ReportJobData = { ...JOB_DATA, providerId: 'fr-pa' };
  const withRates = (...rates: number[]) => ({
    ...FIXTURE_DOCUMENT,
    data: {
      ...FIXTURE_DOCUMENT.data,
      currency: 'EUR',
      lines: rates.map((vatRate, index) => ({
        description: `Service ${index + 1}`,
        quantity: 1,
        unit: 'h',
        unitPrice: 100,
        vatRate,
      })),
    },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
    mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
    mockedLoadOperation.mockResolvedValue({
      kind: 'invoice',
      sellerCountryCode: 'FR',
      buyerType: 'INDIVIDUAL',
      buyerCountryCode: 'FR',
      documentIssueDate: '2026-09-02',
      companyProfile: { sizeCategory: 'LARGE', vatRegime: 'REAL_MONTHLY' },
      vatOnCollection: true,
      lineNatures: ['service', 'service'],
    });
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    mockedJournalSynthetic.mockResolvedValue(1);
  });

  it('declares a B2C invoice whose lines are all taxed', async () => {
    mockedFindOwnedDocument.mockResolvedValue(withRates(20, 10));
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare });

    expect(await runner.runReport(FR_JOB)).toEqual({ journaled: 1 });
    expect(declare).toHaveBeenCalledTimes(1);
  });

  it('sends nothing and journals nothing for an invoice whose every line is at 0%', async () => {
    mockedFindOwnedDocument.mockResolvedValue(withRates(0, 0));
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare });

    expect(await runner.runReport(FR_JOB)).toEqual({ journaled: 0 });
    expect(declare).not.toHaveBeenCalled();
    expect(mockedJournalSynthetic).not.toHaveBeenCalled();
  });

  it('journals report:blocked, and sends nothing, for an invoice mixing 0% and taxed lines', async () => {
    mockedFindOwnedDocument.mockResolvedValue(withRates(20, 0));
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare });

    expect(await runner.runReport(FR_JOB)).toEqual({ journaled: 1 });
    expect(declare).not.toHaveBeenCalled();
    expect(mockedJournalSynthetic).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'fr-pa',
      REPORT_BLOCKED_STATUS_CODE,
      expect.stringContaining('mixes lines at 0% VAT'),
      undefined,
      '',
    );
  });
});

// Shared setup of the French payment suites: a EUR document with one taxed line, its company, client
// and recorded payment, and journal writes that succeed.
function mockFrenchPaymentContext(
  documentOverrides: Record<string, unknown>,
  taxedLine: (typeof FIXTURE_DOCUMENT.data.lines)[number],
): void {
  vi.clearAllMocks();
  mockedFindOwnedDocument.mockResolvedValue({
    ...FIXTURE_DOCUMENT,
    ...documentOverrides,
    data: { ...FIXTURE_DOCUMENT.data, currency: 'EUR', lines: [taxedLine] },
  });
  mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
  mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
  mockedPrisma.documentPayment.findFirst.mockResolvedValue({
    id: 'payment-1',
    documentAmountMinor: 12000,
    paidAt: new Date('2026-09-10T00:00:00Z'),
    currency: 'EUR',
  });
  mockedCreateAuthorityEvents.mockResolvedValue(1);
  mockedJournalSynthetic.mockResolvedValue(1);
}

// CGI art. 290 A: the payment of a domestic B2B e-invoice is its lifecycle status on the platform
// that carried it, never a B2C payment record.
describe('ReportingRunner.runReport: French domestic B2B payment status', () => {
  const FR_PAYMENT_JOB: ReportJobData = { ...JOB_DATA, providerId: 'fr-pa', paymentId: 'payment-1' };
  const taxedLine = { ...FIXTURE_DOCUMENT.data.lines[0], vatRate: 20 };
  const notDeposited = 'not delivered through the accredited platform';
  const operation = (buyerType: 'COMPANY' | 'INDIVIDUAL') => ({
    kind: 'payment' as const,
    sellerCountryCode: 'FR',
    buyerType,
    buyerCountryCode: 'FR',
    documentIssueDate: '2026-09-02',
    companyProfile: { sizeCategory: 'LARGE', vatRegime: 'REAL_MONTHLY' },
    vatOnCollection: true,
    lineNatures: ['service' as const],
    payment: { amountMinor: 12000, paidAt: '2026-09-10' },
  });

  beforeEach(() => {
    mockFrenchPaymentContext({ transportRef: '4242', channelProviderId: 'pdp' }, taxedLine);
  });

  it('hands the provider the status and the deposit of a domestic business invoice', async () => {
    mockedLoadOperation.mockResolvedValue(operation('COMPANY'));
    const declarePayment = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare: vi.fn(), declarePayment });

    expect(await runner.runReport(FR_PAYMENT_JOB)).toEqual({ journaled: 1 });
    const declared = declarePayment.mock.calls[0][1];
    expect(declared.lifecycleStatus).toBe('fr:212');
    expect(declared.deposit).toEqual({ transportId: 'pdp', reference: '4242' });
    expect(mockedCreateAuthorityEvents).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'fr-pa',
      [SUCCESS_RESULT],
      'payment-1',
    );
  });

  it('tells the provider what other payments already journaled, and about an undeclared twin', async () => {
    mockedLoadOperation.mockResolvedValue(operation('COMPANY'));
    const journaled = (subjectKey: string, id: number) => ({
      providerId: 'fr-pa',
      statusCode: 'SUBMITTED',
      subjectKey,
      rawPayload: { id },
    });
    (listAuthorityEvents as Mock).mockResolvedValue([journaled('payment-0', 70), journaled('payment-1', 71)]);
    const paidAt = new Date('2026-09-10T00:00:00Z');
    mockedPrisma.documentPayment.findMany.mockResolvedValue([{ id: 'payment-0', paidAt }]);
    const declarePayment = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare: vi.fn(), declarePayment });

    await runner.runReport(FR_PAYMENT_JOB);
    expect(declarePayment.mock.calls[0][1].statusHistory).toEqual({
      otherReferences: ['70'],
      undeclaredTwin: false,
    });

    mockedPrisma.documentPayment.findMany.mockResolvedValue([{ id: 'payment-2', paidAt }]);
    await runner.runReport(FR_PAYMENT_JOB);
    expect(declarePayment.mock.calls[1][1].statusHistory.undeclaredTwin).toBe(true);
  });

  it('keeps a private buyer on the B2C payment record, with no status', async () => {
    mockedLoadOperation.mockResolvedValue(operation('INDIVIDUAL'));
    const declarePayment = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare: vi.fn(), declarePayment });

    await runner.runReport(FR_PAYMENT_JOB);
    expect(declarePayment.mock.calls[0][1].lifecycleStatus).toBeUndefined();
  });

  it('neither declares nor journals a payment whose only service line is free', async () => {
    mockedFindOwnedDocument.mockResolvedValue({
      ...FIXTURE_DOCUMENT,
      data: { ...FIXTURE_DOCUMENT.data, currency: 'EUR', lines: [taxedLine, { ...taxedLine, unitPrice: 0 }] },
    });
    mockedLoadOperation.mockResolvedValue({
      ...operation('INDIVIDUAL'),
      lineNatures: ['goods', 'service'],
    });
    const declarePayment = vi.fn();
    const runner = buildRunner({ providerId: 'fr-pa', declare: vi.fn(), declarePayment });

    expect(await runner.runReport(FR_PAYMENT_JOB)).toEqual({ journaled: 0 });
    expect(declarePayment).not.toHaveBeenCalled();
    expect(mockedJournalSynthetic).not.toHaveBeenCalled();
  });

  it('journals report:blocked with the reason when the platform holds no deposit', async () => {
    mockedLoadOperation.mockResolvedValue(operation('COMPANY'));
    const declarePayment = vi.fn().mockRejectedValue(new ChannelNotConnectedError('pdp', notDeposited));
    const runner = buildRunner({ providerId: 'fr-pa', declare: vi.fn(), declarePayment });

    expect(await runner.runReport(FR_PAYMENT_JOB)).toEqual({ journaled: 1 });
    expect(mockedJournalSynthetic).toHaveBeenCalledWith(
      'company-1',
      'doc-1',
      'fr-pa',
      REPORT_BLOCKED_STATUS_CODE,
      expect.stringContaining(notDeposited),
      undefined,
      'payment-1',
    );
    expect(mockedCreateAuthorityEvents).not.toHaveBeenCalled();
  });

  it('sends nothing for a seller under the franchise en base', async () => {
    mockedLoadOperation.mockResolvedValue({
      ...operation('COMPANY'),
      companyProfile: { sizeCategory: 'LARGE', vatRegime: 'FRANCHISE' },
      vatOnCollection: false,
    });
    const declarePayment = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare: vi.fn(), declarePayment });

    expect(await runner.runReport(FR_PAYMENT_JOB)).toEqual({ journaled: 0 });
    expect(declarePayment).not.toHaveBeenCalled();
  });
});

// The international B2B facts name their platform flow in the country data; the runner hands it to the
// provider with the VAT-on-collection answer, so the adapter routes by data, never by country.
describe('ReportingRunner.runReport: French international B2B flows', () => {
  const FR_JOB: ReportJobData = { ...JOB_DATA, providerId: 'fr-pa' };
  const FR_PAYMENT_JOB: ReportJobData = { ...FR_JOB, paymentId: 'payment-1' };
  const taxedLine = { ...FIXTURE_DOCUMENT.data.lines[0], vatRate: 20 };
  const operation = (kind: 'invoice' | 'payment', buyerCountryCode: string) => ({
    kind,
    sellerCountryCode: 'FR',
    buyerType: 'COMPANY' as const,
    buyerCountryCode,
    documentIssueDate: '2026-09-02',
    companyProfile: { sizeCategory: 'LARGE', vatRegime: 'REAL_MONTHLY' },
    vatOnCollection: true,
    lineNatures: ['service' as const],
    ...(kind === 'payment' ? { payment: { amountMinor: 12000, paidAt: '2026-09-10' } } : {}),
  });

  beforeEach(() => {
    mockFrenchPaymentContext({}, taxedLine);
  });

  it('hands the provider the transaction flow for a sale to a business buyer abroad', async () => {
    for (const country of ['DE', 'US']) {
      mockedLoadOperation.mockResolvedValue(operation('invoice', country));
      const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
      const runner = buildRunner({ providerId: 'fr-pa', declare });

      expect(await runner.runReport(FR_JOB)).toEqual({ journaled: 1 });
      expect(declare.mock.calls[0][1].flow).toBe('10.1');
      expect(declare.mock.calls[0][1].vatOnCollection).toBe(true);
    }
  });

  it('hands the provider the payment flow, never a status, for a foreign business buyer', async () => {
    mockedLoadOperation.mockResolvedValue(operation('payment', 'DE'));
    const declarePayment = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare: vi.fn(), declarePayment });

    expect(await runner.runReport(FR_PAYMENT_JOB)).toEqual({ journaled: 1 });
    const declared = declarePayment.mock.calls[0][1];
    expect(declared.invoice.flow).toBe('10.2');
    expect(declared.lifecycleStatus).toBeUndefined();
  });

  it('carries the VAT category the tax engine stored on a 0% line to the provider', async () => {
    const intraEuLine = {
      ...taxedLine,
      vatRate: 0,
      __crossBorderCategory: 'K',
      __crossBorderExemptionReason: 'Intra-community supply',
    };
    mockedFindOwnedDocument.mockResolvedValue({
      ...FIXTURE_DOCUMENT,
      data: { ...FIXTURE_DOCUMENT.data, currency: 'EUR', lines: [intraEuLine] },
    });
    mockedLoadOperation.mockResolvedValue(operation('invoice', 'DE'));
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare });

    expect(await runner.runReport(FR_JOB)).toEqual({ journaled: 1 });
    expect(declare.mock.calls[0][1].lines[0]).toMatchObject({
      vatRatePercent: 0,
      vatCategory: 'K',
      exemptionReason: 'Intra-community supply',
    });
  });

  it('sends a domestic business sale nowhere: the platform already carries its e-invoice', async () => {
    mockedLoadOperation.mockResolvedValue(operation('invoice', 'FR'));
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'fr-pa', declare });

    expect(await runner.runReport(FR_JOB)).toEqual({ journaled: 0 });
    expect(declare).not.toHaveBeenCalled();
  });
});

describe('ReportingRunner.runReport, copy already delivered by its transport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(FIXTURE_COMPANY);
    mockedPrisma.client.findFirstOrThrow.mockResolvedValue(FIXTURE_CLIENT);
    mockedCreateAuthorityEvents.mockResolvedValue(1);
    mockedJournalSynthetic.mockResolvedValue(1);
  });

  const run = async (channelProviderId: string) => {
    mockedFindOwnedDocument.mockResolvedValue({ ...FIXTURE_DOCUMENT, channelProviderId });
    mockedLoadOperation.mockResolvedValueOnce({
      kind: 'invoice',
      sellerCountryCode: 'IT',
      buyerType: 'INDIVIDUAL',
      buyerCountryCode: 'DE',
      documentIssueDate: '2027-03-01',
      companyProfile: {},
      vatOnCollection: true,
      lineNatures: ['service'],
    });
    const declare = vi.fn().mockResolvedValue(SUCCESS_RESULT);
    const runner = buildRunner({ providerId: 'transport-copy', declare });
    await runner.runReport({ ...JOB_DATA, providerId: 'transport-copy' });
    return declare;
  };

  it('records the delivery although the profession is unanswered', async () => {
    expect(await run('sdi')).toHaveBeenCalledTimes(1);
    expect(mockedJournalSynthetic).not.toHaveBeenCalled();
  });

  it('stays blocked when the document went out by another channel', async () => {
    expect(await run('email')).not.toHaveBeenCalled();
    expect(mockedJournalSynthetic).toHaveBeenCalledTimes(1);
  });
});
