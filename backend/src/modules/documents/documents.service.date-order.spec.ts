import { vi, type Mock } from 'vitest';

import { ActionExtensionRegistry } from './actions/action-extensions';
import { ActionRegistry } from './actions/action-registry';
import { ContributionRegistry } from './contributions/contribution-registry';
import * as countryPolicy from './country-policy/country-policy';
import { FieldKindRegistry, registerCoreFieldKinds } from './descriptors/field-kinds';
import { DocumentTypeRegistry } from './descriptors/type-registry';
import { DocumentsService } from './documents.service';
import * as persistence from './persistence';
import { EntityReferenceRegistry } from './references/reference-registry';
import { TransportRegistry } from './transports/transport-registry';

vi.mock('./persistence');
vi.mock('./country-policy/country-policy');

const INVERTED = { issueDate: '2026-12-22', dueDate: '2020-01-01' };

/** A minimal type declaring both dates, with a handler that only records that it ran. */
function buildService(typeId: string) {
  const typeRegistry = new DocumentTypeRegistry();
  typeRegistry.register({
    id: typeId,
    label: 'Dated',
    statuses: [{ id: 'sent', label: 'Sent' }],
    initialStatus: 'sent',
    fields: [
      { key: 'issueDate', kind: 'date', label: 'Date', required: true },
      { key: 'dueDate', kind: 'date', label: 'Due date', required: true },
    ],
    actions: [{ id: 'record-payment', label: 'Record payment', availableWhen: 'always' }],
  });

  const fieldKindRegistry = new FieldKindRegistry();
  registerCoreFieldKinds(fieldKindRegistry);

  const handler = vi.fn(async () => ({ changed: true }));
  const actionRegistry = new ActionRegistry();
  actionRegistry.register(typeId, 'record-payment', handler);

  const service = new DocumentsService(
    typeRegistry,
    fieldKindRegistry,
    actionRegistry,
    new ActionExtensionRegistry(),
    new EntityReferenceRegistry(),
    new TransportRegistry(),
    new ContributionRegistry(),
  );
  return { service, handler };
}

describe('DocumentsService: due date before issue date', () => {
  beforeEach(() => {
    (countryPolicy.evaluateCountryPolicy as Mock).mockResolvedValue({ allowed: true });
  });
  afterEach(() => vi.resetAllMocks());

  it('refuses a new document with inverted dates', async () => {
    const { service, handler } = buildService('dated');

    await expect(
      service.runAction('company-1', 'dated', 'record-payment', { data: INVERTED }),
    ).rejects.toThrow();
    expect(handler).not.toHaveBeenCalled();
  });

  it('accepts a payment on a stored document whose dates are already inverted', async () => {
    (persistence.findOwnedDocument as Mock).mockResolvedValue({
      id: 'doc-1',
      typeId: 'dated',
      status: 'sent',
      data: INVERTED,
    });
    const { service, handler } = buildService('dated');

    await service.runAction('company-1', 'dated', 'record-payment', { documentId: 'doc-1', data: INVERTED });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('accepts a received invoice with inverted dates', async () => {
    const { service, handler } = buildService('received-invoice');

    await service.runAction('company-1', 'received-invoice', 'record-payment', { data: INVERTED });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
