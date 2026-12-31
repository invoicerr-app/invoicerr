import { vi, type Mock } from 'vitest';

import prisma from '@/prisma/prisma.service';

import * as journal from '../conformity/authority-events.persistence';
import type { DocumentQueueDispatcher } from '../queue/document-queue.dispatcher';
import { DeclarationActionsService } from './declaration-actions.service';

vi.mock('../conformity/authority-events.persistence');
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    documentAuthorityEvent: { findFirst: vi.fn(), findMany: vi.fn() },
    documentPayment: { findFirst: vi.fn() },
  },
}));

const db = prisma as unknown as {
  documentAuthorityEvent: { findFirst: Mock; findMany: Mock };
  documentPayment: { findFirst: Mock };
};
const journaled = journal.journalSyntheticEvent as Mock;
const enqueueReport = vi.fn();
const isReportPending = vi.fn();
const service = new DeclarationActionsService({
  enqueueReport,
  isReportPending,
} as unknown as DocumentQueueDispatcher);
const actor = { id: 'user-1', name: 'Ada Lovelace' };

function given({ status = 'sent', subjectKey = 'pay-1', later = [] as string[] } = {}) {
  db.documentAuthorityEvent.findFirst.mockResolvedValue({
    documentId: 'doc-1',
    providerId: 'fr-pa',
    subjectKey,
    document: { typeId: 'invoice', status },
  });
  db.documentAuthorityEvent.findMany.mockResolvedValue(
    ['report:failed', ...later].map((statusCode, index) => ({
      id: `evt-${index}`,
      statusCode,
      attempt: 0,
      createdAt: new Date(Date.UTC(2026, 0, 1, 10, index)),
    })),
  );
}

describe('DeclarationActionsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    journaled.mockResolvedValue(1);
    isReportPending.mockResolvedValue(false);
    db.documentPayment.findFirst.mockResolvedValue({ reversedBy: null });
  });

  it('journals who asked, then queues the next attempt', async () => {
    given();
    await service.retry('company-1', 'evt-0', actor);

    expect(journaled.mock.calls[0]).toEqual([
      'company-1',
      'doc-1',
      'fr-pa',
      'report:retried',
      'Retry requested by Ada Lovelace.',
      expect.any(Date),
      'pay-1',
      { attempt: 1, rawPayload: { actor } },
    ]);
    expect(enqueueReport).toHaveBeenCalledWith(
      expect.objectContaining({ attempt: 1, paymentId: 'pay-1', typeId: 'invoice' }),
    );
  });

  it('refuses a cancelled payment', async () => {
    given();
    db.documentPayment.findFirst.mockResolvedValue({ reversedBy: { id: 'pay-2' } });

    await expect(service.retry('company-1', 'evt-0', actor)).rejects.toThrow('cancelled');
    expect(journaled).not.toHaveBeenCalled();
    expect(enqueueReport).not.toHaveBeenCalled();
  });

  it.each(['SUBMITTED', 'report:marked-done', 'report:not-required'])(
    'refuses a line already settled by %s',
    async (code) => {
      given({ later: [code] });

      await expect(service.retry('company-1', 'evt-0', actor)).rejects.toThrow('settled');
      await expect(service.markDone('company-1', 'evt-0', actor)).rejects.toThrow('settled');
      expect(journaled).not.toHaveBeenCalled();
    },
  );

  it('asks about an imported invoice before anything is journaled', async () => {
    given({ status: 'imported' });

    await expect(service.retry('company-1', 'evt-0', actor)).rejects.toMatchObject({
      response: { code: 'DECLARATION_ANSWER_REQUIRED' },
    });
    expect(journaled).not.toHaveBeenCalled();
  });

  it('sends nothing when an imported payment was already declared', async () => {
    given({ status: 'imported' });

    await expect(service.retry('company-1', 'evt-0', actor, true)).resolves.toEqual({
      statusCode: 'report:marked-done',
    });
    expect(enqueueReport).not.toHaveBeenCalled();
  });

  it('refuses while a job is still running', async () => {
    given();
    isReportPending.mockResolvedValue(true);

    await expect(service.retry('company-1', 'evt-0', actor)).rejects.toThrow('processed');
    expect(journaled).not.toHaveBeenCalled();
  });

  it('queues nothing when another request took the same attempt', async () => {
    given();
    journaled.mockResolvedValue(0);

    await expect(service.retry('company-1', 'evt-0', actor)).rejects.toThrow('someone else');
    expect(enqueueReport).not.toHaveBeenCalled();
  });
});
