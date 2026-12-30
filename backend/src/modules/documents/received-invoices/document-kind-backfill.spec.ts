import { vi, type Mock } from 'vitest';

import prisma from '@/prisma/prisma.service';

import { backfillReceivedDocumentKinds } from './document-kind-backfill';
import * as storage from './storage';

vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: { $queryRaw: vi.fn(), $executeRaw: vi.fn() },
}));
vi.mock('./storage');

const queryRaw = (prisma as unknown as { $queryRaw: Mock }).$queryRaw;
const executeRaw = (prisma as unknown as { $executeRaw: Mock }).$executeRaw;
const readInboundFile = storage.readInboundFile as Mock;

const row = (id: string) => ({
  id,
  companyId: 'company-1',
  fileRef: `ref-${id}`,
  fileName: 'deposit.xml',
  fileMime: 'application/xml',
});
const cii = (code: string) =>
  Buffer.from(
    `<CrossIndustryInvoice><ExchangedDocument><ID>A-1</ID><TypeCode>${code}</TypeCode></ExchangedDocument></CrossIndustryInvoice>`,
  );
/** The JSON merged into the record by the nth update. */
const patch = (call: number) => JSON.parse(executeRaw.mock.calls[call][1] as string);

describe('backfillReceivedDocumentKinds', () => {
  beforeEach(() => vi.resetAllMocks());

  it('marks an already recorded credit note from its stored file', async () => {
    queryRaw.mockResolvedValue([row('a')]);
    readInboundFile.mockResolvedValue(cii('381'));

    expect(await backfillReceivedDocumentKinds()).toEqual({ creditNotes: 1, failed: 0 });
    expect(patch(0)).toEqual({
      documentKind: 'credit-note',
      documentKindChecked: true,
      documentKindFromSupplierXml: true,
      documentTypeCode: '381',
      documentTypeWarnings: [],
    });
  });

  it('names an unknown code, and leaves a record it cannot read for the next boot', async () => {
    queryRaw.mockResolvedValue([row('a'), row('b'), row('c')]);
    readInboundFile
      .mockResolvedValueOnce(cii('999'))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('storage unavailable'));

    expect(await backfillReceivedDocumentKinds()).toEqual({ creditNotes: 0, failed: 1 });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(patch(0)).not.toHaveProperty('documentKind');
    expect(patch(0).documentTypeWarnings).toEqual([expect.objectContaining({ params: { code: '999' } })]);
  });
});
