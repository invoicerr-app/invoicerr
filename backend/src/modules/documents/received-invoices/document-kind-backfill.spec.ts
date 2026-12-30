import { afterAll, describe, expect, it, vi, type Mock } from 'vitest';

import prisma from '@/prisma/prisma.service';

import { createTestCompany } from '../__tests__/issuable-client';
import { backfillReceivedDocumentKinds } from './document-kind-backfill';
import * as storage from './storage';

vi.mock('./storage');

const cii = (code: string) =>
  Buffer.from(
    `<CrossIndustryInvoice><ExchangedDocument><ID>A-1</ID><TypeCode>${code}</TypeCode></ExchangedDocument></CrossIndustryInvoice>`,
  );
/** Only this spec's own files resolve: the pass reads every company, other specs' records included. */
const FILES: Record<string, Buffer> = { 'kind-381': cii('381'), 'kind-999': cii('999') };

const companies: string[] = [];
afterAll(async () => {
  await prisma.company.deleteMany({ where: { id: { in: companies } } });
});

describe('backfillReceivedDocumentKinds against Postgres', () => {
  it('corrects stored records from their file, once, and leaves an unreadable one for later', async () => {
    const { id: companyId } = await createTestCompany('Kind Backfill');
    companies.push(companyId);
    (storage.readInboundFile as Mock).mockImplementation(async (_company: string, fileRef: string) => {
      if (fileRef === 'kind-broken') throw new Error('storage unavailable');
      return FILES[fileRef];
    });
    const record = (fileRef: string) =>
      prisma.documentInstance.create({
        data: {
          companyId,
          typeId: 'received-invoice',
          status: 'approved',
          data: { fileRef, fileMime: 'application/xml', supplier: 'A' },
        },
      });
    const [creditNote, unknown, missing, broken] = await Promise.all(
      ['kind-381', 'kind-999', 'kind-missing', 'kind-broken'].map(record),
    );
    const stored = async (id: string) =>
      (await prisma.documentInstance.findUniqueOrThrow({ where: { id } })).data;

    const summary = await backfillReceivedDocumentKinds();
    expect(summary).toMatchObject({ creditNotes: 1, failed: 1 });
    // At least ours: other specs' records have no file under this mock.
    expect(summary.missing).toBeGreaterThanOrEqual(1);

    expect(await stored(creditNote.id)).toEqual({
      fileRef: 'kind-381',
      fileMime: 'application/xml',
      supplier: 'A',
      documentKind: 'credit-note',
      documentKindChecked: true,
      documentKindFromSupplierXml: true,
      documentTypeCode: '381',
      documentTypeWarnings: [],
    });
    expect(await stored(unknown.id)).toMatchObject({
      documentKindChecked: true,
      documentTypeWarnings: [expect.objectContaining({ params: { code: '999' } })],
    });
    expect(await stored(unknown.id)).not.toHaveProperty('documentKind');
    const untouched = { fileMime: 'application/xml', supplier: 'A' };
    expect(await stored(missing.id)).toEqual({ ...untouched, fileRef: 'kind-missing' });
    expect(await stored(broken.id)).toEqual({ ...untouched, fileRef: 'kind-broken' });

    expect(await backfillReceivedDocumentKinds()).toMatchObject({ creditNotes: 0, failed: 1 });
  });
});
