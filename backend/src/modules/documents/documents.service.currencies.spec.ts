import { vi, type Mock } from 'vitest';

import { BadRequestException } from '@nestjs/common';

import { ActionExtensionRegistry } from './actions/action-extensions';
import { ActionRegistry } from './actions/action-registry';
import { registerInvoiceActions } from './actions/invoice-actions';
import { ContributionRegistry } from './contributions/contribution-registry';
import * as countryPolicy from './country-policy/country-policy';
import { FieldKindRegistry, registerCoreFieldKinds } from './descriptors/field-kinds';
import { buildInvoiceDescriptor } from './descriptors/invoice.descriptor';
import { acceptCurrencies, keptCurrencies } from './descriptors/kept-currencies';
import { DocumentTypeRegistry } from './descriptors/type-registry';
import { validateAgainstDescriptor } from './descriptors/validate';
import { DocumentsService } from './documents.service';
import * as takeNumber from './numbering/take-number';
import * as persistence from './persistence';
import { EntityReferenceRegistry } from './references/reference-registry';
import { TransportRegistry } from './transports/transport-registry';

vi.mock('./persistence');
vi.mock('./numbering/take-number');
vi.mock('./country-policy/country-policy');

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
  const error = await run.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse();
}

describe('a document in a currency that is not in force', () => {
  beforeEach(() => {
    (countryPolicy.evaluateCountryPolicy as Mock).mockResolvedValue({ allowed: true });
  });
  afterEach(() => vi.resetAllMocks());

  it('cannot be saved as a new draft', async () => {
    const response = await refusal(
      buildService().runAction('company-1', 'invoice', 'save-draft', { data: invoice('BTC') }),
    );

    expect(response).toMatchObject({ errors: [{ key: 'currency', message: currencyMessage('BTC') }] });
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });

  it('is refused on send before any number is taken, even as an existing draft', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue({
      id: 'doc-1',
      typeId: 'invoice',
      status: 'draft',
      number: null,
      displayNumber: null,
      data: invoice('HRK'),
    });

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
      fields: [
        {
          key: 'currency',
          kind: 'select',
          label: 'Currency',
          required: true,
          isCurrency: true,
          lockedFromReference: { field: 'invoice', entity: 'invoice', sourceKey: 'currency' },
        },
      ],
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
