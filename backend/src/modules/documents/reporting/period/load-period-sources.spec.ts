/**
 * `load-period-sources.ts`: the issued documents of a period as the aggregation counts them, with the
 * database and the company policy mocked. What is checked here is the nature of each line, which decides
 * whether the document can be counted at all when the obligation groups by supply kind.
 */
import { type Mock, vi } from 'vitest';

import prisma from '@/prisma/prisma.service';

import * as countryPolicy from '../../country-policy/country-policy';
import * as persistence from '../../persistence';
import { aggregatePeriod } from './aggregate';
import { loadPeriodSources } from './load-period-sources';
import { fixtureObligation } from './period-test-fixtures';

vi.mock('../../persistence');
vi.mock('../../country-policy/country-policy');
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    client: { findMany: vi.fn() },
    article: { findMany: vi.fn() },
  },
}));

const mockedPrisma = prisma as unknown as { client: { findMany: Mock }; article: { findMany: Mock } };
const mockedList = persistence.listAllDocuments as Mock;
const mockedFindByIds = persistence.findOwnedDocumentsByIds as Mock;

const obligation = fixtureObligation();
const PERIOD = '2026-11';

function row(fields: Record<string, unknown>) {
  return { description: 'Item', quantity: 1, unitPrice: 100, vatRate: '0', ...fields };
}

function invoice(id: string, lines: Record<string, unknown>[]) {
  return {
    id,
    typeId: 'invoice',
    displayNumber: id,
    status: 'sent',
    data: { client: 'client-1', issueDate: '2026-11-10', currency: 'EUR', lines },
  };
}

async function sourceOf(documents: { typeId: string }[]) {
  mockedList.mockImplementation(async (_companyId: string, { typeId }: { typeId: string }) =>
    documents.filter((document) => document.typeId === typeId),
  );
  const source = (await loadPeriodSources('company-1', obligation, [PERIOD])).get(PERIOD);
  if (!source) throw new Error('No source was loaded for the period.');
  return source;
}

describe('loadPeriodSources: the nature of a line', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    (countryPolicy.resolveCompanyCountryCode as Mock).mockResolvedValue('PL');
    (countryPolicy.resolveCompanyProfile as Mock).mockResolvedValue({});
    mockedFindByIds.mockResolvedValue([]);
    mockedPrisma.client.findMany.mockResolvedValue([
      {
        id: 'client-1',
        type: 'COMPANY',
        country: null,
        countryCode: 'DE',
        partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
      },
    ]);
    mockedPrisma.article.findMany.mockResolvedValue([{ id: 'article-goods', type: 'PRODUCT' }]);
  });

  it('reads the supply type declared on a line with no article, so the period can be exported', async () => {
    const source = await sourceOf([
      invoice('INV-1', [row({ articleId: 'article-goods' })]),
      invoice('INV-2', [row({ supplyType: 'SERVICES' }), row({ supplyType: 'GOODS' })]),
    ]);

    const { rows, undetermined } = aggregatePeriod(obligation.aggregation!, source);

    expect(undetermined).toEqual([]);
    expect(rows.map(({ keys, amountMinor }) => [keys.supplyKind, amountMinor])).toEqual([
      ['goods', 20000],
      ['service', 10000],
    ]);
  });

  it('keeps the article nature over the supply type', async () => {
    const source = await sourceOf([
      invoice('INV-1', [row({ articleId: 'article-goods', supplyType: 'SERVICES' })]),
    ]);

    expect(source.documents[0].lines.map(({ nature }) => nature)).toEqual(['goods']);
  });

  it('leaves a line with neither undetermined rather than guessing', async () => {
    const source = await sourceOf([
      invoice('INV-1', [row({ supplyType: 'GOODS' }), row({ supplyType: 'other' })]),
    ]);

    const { rows, undetermined } = aggregatePeriod(obligation.aggregation!, source);

    expect(rows).toEqual([]);
    expect(undetermined).toEqual([
      expect.objectContaining({
        documentId: 'INV-1',
        reason: expect.stringContaining('no article and no supply type'),
      }),
    ]);
  });

  it('reads the supply type of the invoice that a linked credit note corrects', async () => {
    mockedFindByIds.mockResolvedValue([
      invoice('INV-1', [
        row({ $rowId: 'row-kept-0001', supplyType: 'GOODS' }),
        row({ $rowId: 'row-credited-1', supplyType: 'SERVICES' }),
      ]),
    ]);
    const source = await sourceOf([
      {
        id: 'CN-1',
        typeId: 'credit-note',
        displayNumber: 'CN-1',
        status: 'sent',
        data: { invoice: 'INV-1', correctedLines: ['row-credited-1'], issueDate: '2026-11-20' },
      } as { typeId: string },
    ]);

    expect(source.documents[0]).toMatchObject({ sign: -1, lines: [{ nature: 'service' }] });
  });
});
