import { vi, type Mock } from 'vitest';

import { BadRequestException } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';

import { ActionExtensionRegistry } from './actions/action-extensions';
import { ActionRegistry } from './actions/action-registry';
import { registerInvoiceActions } from './actions/invoice-actions';
import { ContributionRegistry } from './contributions/contribution-registry';
import * as countryPolicy from './country-policy/country-policy';
import { FieldKindRegistry, registerCoreFieldKinds } from './descriptors/field-kinds';
import { buildCreditNoteDescriptor } from './descriptors/credit-note.descriptor';
import { buildInvoiceDescriptor } from './descriptors/invoice.descriptor';
import { buildNativeDocumentTypeDescriptors } from './descriptors/native-types';
import { buildReceivedInvoiceDescriptor } from './descriptors/received-invoice.descriptor';
import { acceptCurrencies, keptCurrencies } from './descriptors/kept-currencies';
import { DocumentTypeRegistry } from './descriptors/type-registry';
import { DocumentTypeDescriptor } from './descriptors/types';
import { validateAgainstDescriptor } from './descriptors/validate';
import { DocumentsService } from './documents.service';
import * as takeNumber from './numbering/take-number';
import * as persistence from './persistence';
import { EntityReferenceRegistry } from './references/reference-registry';
import { ROW_ID_KEY } from './row-selection/row-selection';
import { TransportRegistry } from './transports/transport-registry';

vi.mock('./persistence');
vi.mock('./numbering/take-number');
vi.mock('./country-policy/country-policy');
// The only two reads these paths make outside `persistence`: the invoice a credit note names, and the
// company's custom fields. The latter is not a `vi.fn`, so `resetAllMocks` leaves it answering.
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    documentInstance: { findFirst: vi.fn() },
    companyCustomField: { findMany: async () => [] },
  },
}));

const descriptor = buildInvoiceDescriptor();

function fieldKinds() {
  const registry = new FieldKindRegistry();
  registerCoreFieldKinds(registry);
  return registry;
}

function buildService() {
  const typeRegistry = new DocumentTypeRegistry();
  typeRegistry.register(buildInvoiceDescriptor());
  const transportRegistry = new TransportRegistry();
  const actionRegistry = new ActionRegistry();
  registerInvoiceActions(actionRegistry, {
    transportRegistry,
    queueDispatcher: { enqueueAction: vi.fn() },
  });
  return new DocumentsService(
    typeRegistry,
    fieldKinds(),
    actionRegistry,
    new ActionExtensionRegistry(),
    new EntityReferenceRegistry(),
    transportRegistry,
    new ContributionRegistry(),
  );
}

/** A real descriptor with a handler that only records that the gates let the action through. */
function serviceWithHandler(
  type: DocumentTypeDescriptor,
  actionId: string,
  referencedTypes: DocumentTypeDescriptor[] = [],
) {
  const typeRegistry = new DocumentTypeRegistry();
  for (const registered of [type, ...referencedTypes]) typeRegistry.register(registered);
  const handler = vi.fn(async () => ({ changed: true }));
  const actionRegistry = new ActionRegistry();
  actionRegistry.register(type.id, actionId, handler);
  const service = new DocumentsService(
    typeRegistry,
    fieldKinds(),
    actionRegistry,
    new ActionExtensionRegistry(),
    new EntityReferenceRegistry(),
    new TransportRegistry(),
    new ContributionRegistry(),
  );
  return { service, handler };
}

const invoice = (currency: string) => ({
  client: 'client-1',
  issueDate: '2026-01-01',
  dueDate: '2026-01-31',
  currency,
  lines: [{ description: 'Widget', quantity: 2, unit: 'unit', unitPrice: 9.9, vatRate: '20' }],
});

const currencyMessage = (code: string) =>
  `"Currency" "${code}" is not a currency in force (ISO 4217). Choose another one.`;

async function refusal(run: Promise<unknown>) {
  const error = await run.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse();
}

/** An invoice as `persistence` returns it, numbered once it has left "draft". */
function storedInvoice(status: string, data: Record<string, unknown>, number: number | null = 4) {
  return { id: 'doc-1', typeId: 'invoice', status, number, displayNumber: null, data };
}

beforeEach(() => {
  (countryPolicy.evaluateCountryPolicy as Mock).mockResolvedValue({ allowed: true });
});
afterEach(() => vi.resetAllMocks());

describe('a document in a currency that is not in force', () => {
  it('cannot be saved as a new draft', async () => {
    const response = await refusal(
      buildService().runAction('company-1', 'invoice', 'save-draft', { data: invoice('BTC') }),
    );

    expect(response).toMatchObject({ errors: [{ key: 'currency', message: currencyMessage('BTC') }] });
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });

  it('is refused on send before any number is taken, even as an existing draft', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(storedInvoice('draft', invoice('HRK'), null));

    const response = await refusal(
      buildService().runAction('company-1', 'invoice', 'send', {
        documentId: 'doc-1',
        data: invoice('HRK'),
      }),
    );

    expect(response).toMatchObject({ errors: [{ key: 'currency', message: currencyMessage('HRK') }] });
    expect(takeNumber.takeDocumentNumberForTransition).not.toHaveBeenCalled();
    expect(takeNumber.takeDocumentNumberForTransitionWithStatus).not.toHaveBeenCalled();
  });
});

describe('keptCurrencies', () => {
  const noReference = vi.fn().mockResolvedValue(null);
  const keep = (existing: Parameters<typeof keptCurrencies>[0]['existing'], numbered = true) =>
    keptCurrencies({
      fields: descriptor.fields,
      data: invoice('HRK'),
      numbered,
      existing,
      findReferenced: noReference,
    });

  it('keeps the currency of a numbered or imported document', async () => {
    expect(await keep({ number: 4, data: { currency: 'HRK' } })).toEqual(['HRK']);
    expect(await keep({ displayNumber: 'OLD-4', data: { currency: 'HRK' } })).toEqual(['HRK']);
  });

  it('does not keep the currency of an unnumbered draft, or of a new document', async () => {
    expect(await keep({ number: null, data: { currency: 'HRK' } })).toEqual([]);
    expect(await keep(undefined)).toEqual([]);
  });

  it('keeps the currency of a stored record of a type that takes no number', async () => {
    expect(await keep({ data: { currency: 'HRK' } }, false)).toEqual(['HRK']);
  });

  it('keeps the currency inherited from the issued invoice a credit note is locked to', async () => {
    const kept = await keptCurrencies({
      fields: buildCreditNoteDescriptor().fields,
      data: { invoice: 'inv-1', currency: 'HRK' },
      numbered: true,
      findReferenced: vi.fn().mockResolvedValue({ number: 1, data: { currency: 'HRK' } }),
    });

    expect(kept).toEqual(['HRK']);
  });

  it('lets the kept code validate, and no other retired one', () => {
    const fields = acceptCurrencies(descriptor.fields, ['HRK']);

    expect(validateAgainstDescriptor(fields, invoice('HRK'), fieldKinds())).toEqual([]);
    expect(validateAgainstDescriptor(fields, invoice('BTC'), fieldKinds())).toEqual([
      { key: 'currency', message: currencyMessage('BTC') },
    ]);
  });
});

describe('actions that must still accept a code that is no longer offered', () => {
  it('records the full payment of an issued invoice in its own withdrawn currency', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(storedInvoice('sent', invoice('HRK')));
    const { service, handler } = serviceWithHandler(buildInvoiceDescriptor(), 'record-payment');

    await service.runAction('company-1', 'invoice', 'record-payment', {
      documentId: 'doc-1',
      data: invoice('HRK'),
      params: { amount: 23.76, currency: 'HRK', paidAt: '2026-02-01' },
    });

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('records a supplier invoice in a withdrawn currency, not in a code ISO never had', async () => {
    const { service, handler } = serviceWithHandler(buildReceivedInvoiceDescriptor(), 'receive');

    await service.runAction('company-1', 'received-invoice', 'receive', { data: { currency: 'BGN' } });
    expect(handler).toHaveBeenCalledTimes(1);

    const response = await refusal(
      service.runAction('company-1', 'received-invoice', 'receive', { data: { currency: 'BTC' } }),
    );
    expect(response).toMatchObject({ errors: [{ key: 'currency', message: currencyMessage('BTC') }] });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('a credit note in the withdrawn currency of the invoice it corrects', () => {
  const linkedInvoice = (status: string, number: number | null) =>
    storedInvoice(
      status,
      {
        ...invoice('HRK'),
        lines: [{ [ROW_ID_KEY]: 'line-1', description: 'Widget', quantity: 2, unitPrice: 9.9 }],
      },
      number,
    );
  const creditNote = {
    invoice: 'doc-1',
    issueDate: '2026-02-01',
    currency: 'HRK',
    correctedLines: ['line-1'],
  };

  function givenLinkedInvoice(stored: ReturnType<typeof linkedInvoice>) {
    (prisma.documentInstance.findFirst as Mock).mockResolvedValue(stored);
    (persistence.findOwnedDocument as Mock).mockResolvedValue(stored);
  }

  const saveDraft = (data: Record<string, unknown>) => {
    // The corrected lines are picked from the invoice, so its type has to be registered too.
    const { service, handler } = serviceWithHandler(buildCreditNoteDescriptor(), 'save-draft', [
      buildInvoiceDescriptor(),
    ]);
    return { run: service.runAction('company-1', 'credit-note', 'save-draft', { data }), handler };
  };

  const hrkRefusal = {
    errors: expect.arrayContaining([{ key: 'currency', message: currencyMessage('HRK') }]),
  };

  it('is saved when that invoice is issued', async () => {
    givenLinkedInvoice(linkedInvoice('sent', 4));
    const { run, handler } = saveDraft(creditNote);

    await run;

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('is refused while that invoice is still a draft', async () => {
    givenLinkedInvoice(linkedInvoice('draft', null));
    const { run, handler } = saveDraft(creditNote);

    expect(await refusal(run)).toMatchObject(hrkRefusal);
    expect(handler).not.toHaveBeenCalled();
  });

  it('is refused without a linked invoice', async () => {
    const { run, handler } = saveDraft({ ...creditNote, invoice: undefined, correctedLines: [] });

    expect(await refusal(run)).toMatchObject(hrkRefusal);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('a queued send that runs again after a failure', () => {
  it('keeps the withdrawn currency of the numbered invoice it replays', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue(storedInvoice('send_failed', invoice('HRK')));
    const { service, handler } = serviceWithHandler(buildInvoiceDescriptor(), 'send');

    await service.runAction(
      'company-1',
      'invoice',
      'send',
      { documentId: 'doc-1', data: invoice('HRK') },
      undefined,
      true, // isQueuedReplay
    );

    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('currency fields', () => {
  it('all carry isCurrency, so that a stored code reaches the server', () => {
    const currencyFields = buildNativeDocumentTypeDescriptors().flatMap((type) =>
      [...type.fields, ...type.actions.flatMap((action) => action.params ?? [])].filter(
        (field) => field.key === 'currency',
      ),
    );

    expect(currencyFields.length).toBeGreaterThanOrEqual(7);
    expect(currencyFields.filter((field) => !field.isCurrency)).toEqual([]);
  });
});
