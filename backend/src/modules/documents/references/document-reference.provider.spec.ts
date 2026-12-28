import { vi, type Mock } from 'vitest';

import { NotFoundException } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';

import { buildDocumentReferenceProvider } from './document-reference.provider';
import * as persistence from '../persistence';
import { filterLikeListAllDocuments } from '../__tests__/fake-document-instance-table';

vi.mock('../persistence');
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: { company: { findUnique: vi.fn() } },
}));

const listRecentDocuments = persistence.listRecentDocuments as Mock;

/** Hands the picker only the rows the QUERY would have returned. Small on purpose: the picker is the
 *  one read in this module that stays deliberately capped, because nothing is ever computed from it
 *  — see `document-reference.provider.ts`'s own header. */
function seedDocuments(rows: Parameters<typeof filterLikeListAllDocuments>[0]): void {
  listRecentDocuments.mockImplementation(async (_companyId: string, options) =>
    filterLikeListAllDocuments(rows, { typeId: options.typeId, status: options.status }).slice(
      0,
      options.take,
    ),
  );
}

/**
 * This provider is what a document type's own reference fields resolve and search through — the
 * invoice's "origin" (invoice.descriptor.ts) and the credit note's "invoice" (credit-note.descriptor.ts)
 * both go through it, each for a different `typeId`. Only the DocumentInstance persistence boundary is
 * mocked, same discipline as documents.service.spec.ts.
 *
 * Generic on purpose: this used to be quote-reference.provider.ts, hard-coded to "quote" — the tests
 * below run the SAME suite against 'quote' and 'invoice' typeIds to prove the factory itself never
 * assumes which one it is, the same way field-kinds.spec.ts proves a plugin-registered kind validates
 * exactly like a core one.
 */
describe.each([
  { typeId: 'quote', typeLabel: 'Quote' },
  { typeId: 'invoice', typeLabel: 'Invoice' },
])('buildDocumentReferenceProvider("$typeId")', ({ typeId, typeLabel }) => {
  afterEach(() => vi.resetAllMocks());

  function document(id: string, data: unknown) {
    return { id, typeId, status: 'draft', data, createdAt: new Date(), updatedAt: new Date() };
  }

  describe('getFields', () => {
    it('says when the document keeps the old line rounding, so its lines total the same elsewhere', async () => {
      (persistence.findOwnedDocument as Mock).mockResolvedValue({
        ...document('d1', { currency: 'EUR' }),
        linePriceRoundedFirst: true,
      });

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, {} as never);

      expect(await provider.getFields?.('company-1', 'd1')).toEqual({
        currency: 'EUR',
        linePriceRoundedFirst: true,
      });
    });
  });

  describe('search', () => {
    it('labels each result from its client name and issue date, never a computed total', async () => {
      seedDocuments([document('d1', { client: 'client-1', issueDate: '2026-01-15', lines: [] })]);
      const clientsService = { getClientById: vi.fn().mockResolvedValue({ name: 'Acme Corp' }) };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      const results = await provider.search('company-1', '');

      expect(results).toEqual([{ id: 'd1', label: 'Acme Corp - 2026-01-15' }]);
      expect(clientsService.getClientById).toHaveBeenCalledWith('company-1', 'client-1');
    });

    it('reads the company once for a whole page of documents', async () => {
      seedDocuments([
        document('d1', { issueDate: '2026-01-15' }),
        document('d2', { issueDate: '2026-01-16' }),
      ]);
      const clientsService = { getClientById: vi.fn() };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      await provider.search('company-1', '');

      expect(prisma.company.findUnique).toHaveBeenCalledTimes(1);
    });

    it("writes the issue date in the company's document locale", async () => {
      seedDocuments([document('d1', { client: 'client-1', issueDate: '2026-01-15' })]);
      (prisma.company.findUnique as Mock).mockResolvedValue({ documentLocale: 'en-US' });
      const clientsService = { getClientById: vi.fn().mockResolvedValue({ name: 'Acme Corp' }) };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      const [result] = await provider.search('company-1', '');

      expect(result.label).toContain('2026');
      expect(result.label).not.toContain('2026-01-15');
    });

    it('leads with the document number and names the supplier when there is no client', async () => {
      listRecentDocuments.mockResolvedValue([
        { ...document('d1', { supplier: 'supplier-1', issueDate: '2026-01-15' }), displayNumber: 'PO-0001' },
      ]);
      const clientsService = { getClientById: vi.fn().mockResolvedValue({ name: 'Paper Ltd' }) };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      const results = await provider.search('company-1', 'po-0001');

      expect(results).toEqual([{ id: 'd1', label: 'PO-0001 - Paper Ltd - 2026-01-15' }]);
      expect(clientsService.getClientById).toHaveBeenCalledWith('company-1', 'supplier-1');
    });

    it('tells two same-day documents of one client apart by their numbers', async () => {
      listRecentDocuments.mockResolvedValue([
        {
          ...document('d1', { client: 'client-1', issueDate: '2026-12-02' }),
          displayNumber: 'INVOICE-2026-0001',
        },
        {
          ...document('d2', { client: 'client-1', issueDate: '2026-12-02' }),
          displayNumber: 'INVOICE-2026-0002',
        },
      ]);
      const clientsService = { getClientById: vi.fn().mockResolvedValue({ name: 'Acme Corp' }) };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      const results = await provider.search('company-1', '');

      expect(results).toEqual([
        { id: 'd1', label: 'INVOICE-2026-0001 - Acme Corp - 2026-12-02' },
        { id: 'd2', label: 'INVOICE-2026-0002 - Acme Corp - 2026-12-02' },
      ]);
    });

    it('falls back to a labeled id when the document has no client, or the client is gone', async () => {
      seedDocuments([document('d1', {})]);
      const clientsService = { getClientById: vi.fn() };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      const results = await provider.search('company-1', '');

      expect(results).toEqual([{ id: 'd1', label: `${typeLabel} d1` }]);
      expect(clientsService.getClientById).not.toHaveBeenCalled();
    });

    it('filters in memory by the resolved label when a query is given', async () => {
      seedDocuments([
        document('d1', { client: 'client-1', issueDate: '2026-01-15' }),
        document('d2', { client: 'client-2', issueDate: '2026-02-01' }),
      ]);
      const clientsService = {
        getClientById: vi
          .fn()
          .mockResolvedValueOnce({ name: 'Acme Corp' })
          .mockResolvedValueOnce({ name: 'Widget Inc' }),
      };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      const results = await provider.search('company-1', 'acme');

      expect(results).toEqual([{ id: 'd1', label: 'Acme Corp - 2026-01-15' }]);
    });

    it('is scoped to the calling company AND the given type, under an explicit option cap', async () => {
      seedDocuments([]);
      const provider = buildDocumentReferenceProvider(typeId, typeLabel, {
        getClientById: vi.fn(),
      } as never);

      await provider.search('company-1', '');

      // A `take` is passed EXPLICITLY, never inherited from a default — the picker owns the fact that
      // it shows a bounded set of options.
      expect(listRecentDocuments).toHaveBeenCalledWith('company-1', {
        typeId,
        take: expect.any(Number),
      });
    });

    it('offers only the given statuses, filtered in the query so the cap applies after it', async () => {
      seedDocuments([document('d1', {}), { ...document('d2', {}), status: 'validated' }]);
      const clientsService = { getClientById: vi.fn() };
      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never, {
        statuses: ['validated', 'sent'],
      });

      expect(await provider.search('company-1', '')).toEqual([{ id: 'd2', label: `${typeLabel} d2` }]);
      expect(listRecentDocuments).toHaveBeenCalledWith('company-1', {
        typeId,
        status: ['validated', 'sent'],
        take: expect.any(Number),
      });
    });
  });

  describe('resolve', () => {
    it('resolves an existing document to its label', async () => {
      (persistence.findOwnedDocument as Mock).mockResolvedValue(
        document('d1', { client: 'client-1', issueDate: '2026-01-15' }),
      );
      const clientsService = { getClientById: vi.fn().mockResolvedValue({ name: 'Acme Corp' }) };

      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never);
      const result = await provider.resolve('company-1', 'd1');

      expect(result).toEqual({ id: 'd1', label: 'Acme Corp - 2026-01-15' });
      expect(persistence.findOwnedDocument).toHaveBeenCalledWith('company-1', typeId, 'd1');
    });

    it('still labels a document whose status the picker no longer offers', async () => {
      (persistence.findOwnedDocument as Mock).mockResolvedValue(document('d1', {}));
      const clientsService = { getClientById: vi.fn() };
      const provider = buildDocumentReferenceProvider(typeId, typeLabel, clientsService as never, {
        statuses: ['sent'],
      });

      expect(await provider.resolve('company-1', 'd1')).toEqual({ id: 'd1', label: `${typeLabel} d1` });
    });

    it('returns null (not an error) for an id that does not resolve for this company', async () => {
      (persistence.findOwnedDocument as Mock).mockRejectedValue(new NotFoundException('nope'));
      const provider = buildDocumentReferenceProvider(typeId, typeLabel, {
        getClientById: vi.fn(),
      } as never);

      await expect(provider.resolve('company-1', 'missing')).resolves.toBeNull();
    });

    it('lets a non-NotFound error propagate instead of swallowing it', async () => {
      (persistence.findOwnedDocument as Mock).mockRejectedValue(new Error('db is down'));
      const provider = buildDocumentReferenceProvider(typeId, typeLabel, {
        getClientById: vi.fn(),
      } as never);

      await expect(provider.resolve('company-1', 'd1')).rejects.toThrow('db is down');
    });
  });
});
