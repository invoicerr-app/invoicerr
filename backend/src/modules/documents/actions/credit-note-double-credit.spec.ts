/** Issue #1276 - the same invoice line cannot be credited twice. */
import { vi, type Mock } from 'vitest';
import { BadRequestException } from '@nestjs/common';

import * as countryPolicy from '../country-policy/country-policy';
import * as persistence from '../persistence';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { TransportRegistry } from '../transports/transport-registry';
import { ActionRegistry } from './action-registry';
import { registerCreditNoteActions } from './credit-note-actions';

vi.mock('../persistence');
vi.mock('../country-policy/country-policy');

function note(id: string, status: string, correctedLines: string[], invoice = 'invoice-1') {
  return {
    id,
    typeId: 'credit-note',
    status,
    displayNumber: status === 'draft' ? null : `NUMBER-OF-${id}`,
    data: { invoice, correctedLines },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function run(actionId: 'save-draft' | 'send', correctedLines: string[], documentId?: string) {
  const registry = new ActionRegistry();
  registerCreditNoteActions(registry, {
    queueDispatcher: { enqueueAction: vi.fn() },
    transportRegistry: new TransportRegistry(),
    referenceRegistry: new EntityReferenceRegistry(),
  });
  return registry.resolve('credit-note', actionId)!({
    companyId: 'company-1',
    typeId: 'credit-note',
    documentId,
    data: { invoice: 'invoice-1', client: 'client-1', correctedLines, currency: 'EUR' },
    params: {},
  });
}

const ISSUED = ['sending', 'sent', 'send_failed'];

describe('credit note - an invoice line is credited once', () => {
  beforeEach(() => {
    (countryPolicy.resolveCompanyCountryCode as Mock).mockResolvedValue('DE');
    (persistence.findOwnedDocument as Mock).mockImplementation((_companyId, typeId) =>
      Promise.resolve(
        typeId === 'invoice'
          ? { id: 'invoice-1', status: 'sent', data: { currency: 'EUR' } }
          : note('cn-2', 'draft', ['line-1']),
      ),
    );
    (persistence.upsertDocument as Mock).mockResolvedValue({ id: 'cn-new', status: 'draft', data: {} });
  });
  afterEach(() => vi.resetAllMocks());

  const existing = (...notes: ReturnType<typeof note>[]) =>
    (persistence.listAllDocuments as Mock).mockResolvedValue(notes);

  it.each(ISSUED)('refuses a line a "%s" credit note already credits', async (status) => {
    existing(note('cn-1', status, ['line-1']));

    const attempt = run('save-draft', ['line-2', 'line-1']);

    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow('already credited by NUMBER-OF-cn-1');
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });

  it('refuses to send a draft whose line was issued on another credit note meanwhile', async () => {
    existing(note('cn-1', 'sent', ['line-1']), note('cn-2', 'draft', ['line-1']));

    await expect(run('send', ['line-1'], 'cn-2')).rejects.toThrow('already credited by NUMBER-OF-cn-1');
    expect(persistence.upsertDocument).not.toHaveBeenCalled();
  });

  it('allows another line, another invoice, a draft holding the line, and the note itself', async () => {
    existing(
      note('cn-1', 'sent', ['line-2']),
      note('cn-2', 'sent', ['line-1'], 'invoice-2'),
      note('cn-3', 'draft', ['line-1']),
      note('cn-4', 'send_failed', ['line-1']),
    );

    await run('save-draft', ['line-1'], 'cn-4');

    expect(persistence.upsertDocument).toHaveBeenCalled();
  });
});
