/**
 * `operation-context.ts`: the line natures a declaration is classified on. The pure `lineNaturesOf`
 * is checked on its own, then through `loadDeclarationOperation` with the database and the company
 * policy mocked, so the operation it returns keeps exactly the shape the classifier reads.
 */
import { type Mock, vi } from 'vitest';

import prisma from '@/prisma/prisma.service';

import * as countryPolicy from '../country-policy/country-policy';
import * as persistence from '../persistence';
import { LineNature } from './classify';
import { lineNaturesOf, loadDeclarationOperation } from './operation-context';

vi.mock('../persistence');
vi.mock('../country-policy/country-policy');
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    client: { findFirst: vi.fn() },
    article: { findMany: vi.fn() },
  },
}));

const mockedFindOwnedDocument = persistence.findOwnedDocument as Mock;
const mockedResolveCountry = countryPolicy.resolveCompanyCountryCode as Mock;
const mockedResolveProfile = countryPolicy.resolveCompanyProfile as Mock;
const mockedPrisma = prisma as unknown as {
  client: { findFirst: Mock };
  article: { findMany: Mock };
};

const natures = new Map<string, LineNature>([
  ['article-service', 'service'],
  ['article-goods', 'goods'],
]);

describe('lineNaturesOf', () => {
  it('returns undefined when there is no line', () => {
    expect(lineNaturesOf([], natures)).toBeUndefined();
  });

  it('returns the nature of every line, in order, when all are resolved', () => {
    const lines = [{ articleId: 'article-goods' }, { articleId: 'article-service' }];

    expect(lineNaturesOf(lines, natures)).toEqual(['goods', 'service']);
  });

  it('returns undefined when one article is unknown', () => {
    const lines = [{ articleId: 'article-service' }, { articleId: 'article-gone' }];

    expect(lineNaturesOf(lines, natures)).toBeUndefined();
  });

  it('returns undefined when one line has no article', () => {
    const lines = [{ articleId: 'article-service' }, { label: 'free text' }];

    expect(lineNaturesOf(lines, natures)).toBeUndefined();
  });
});

describe('loadDeclarationOperation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedResolveCountry.mockResolvedValue('FR');
    mockedResolveProfile.mockResolvedValue({ vatRegime: 'NORMAL' });
    const client = { type: 'COMPANY', country: 'Belgique', countryCode: 'be' };
    mockedPrisma.client.findFirst.mockResolvedValue(client);
    mockedPrisma.article.findMany.mockResolvedValue([
      { id: 'article-service', type: 'SERVICE' },
      { id: 'article-goods', type: 'PRODUCT' },
    ]);
  });

  function documentWithLines(lines: Record<string, unknown>[]) {
    mockedFindOwnedDocument.mockResolvedValue({
      id: 'doc-1',
      data: { client: 'client-1', issueDate: '2026-12-01T00:00:00.000Z', lines },
    });
  }

  const input = { companyId: 'company-1', typeId: 'invoice', documentId: 'doc-1' };

  it('leaves the line natures undefined when the document has no line', async () => {
    documentWithLines([]);

    const operation = await loadDeclarationOperation(input);

    expect(operation.lineNatures).toBeUndefined();
    expect(mockedPrisma.article.findMany).not.toHaveBeenCalled();
  });

  it('reads every line nature when all articles are resolved', async () => {
    documentWithLines([{ articleId: 'article-service' }, { articleId: 'article-goods' }]);

    const operation = await loadDeclarationOperation(input);

    expect(operation).toEqual({
      kind: 'invoice',
      sellerCountryCode: 'FR',
      buyerType: 'COMPANY',
      buyerCountryCode: 'BE',
      documentIssueDate: '2026-12-01',
      companyProfile: { vatRegime: 'NORMAL' },
      vatOnCollection: true,
      lineNatures: ['service', 'goods'],
      payment: undefined,
    });
  });

  it('leaves the line natures undefined when one article is missing', async () => {
    documentWithLines([{ articleId: 'article-service' }, { articleId: 'article-gone' }]);

    const operation = await loadDeclarationOperation(input);

    expect(operation.lineNatures).toBeUndefined();
  });

  it('leaves the buyer country undefined when the document has no client', async () => {
    mockedFindOwnedDocument.mockResolvedValue({ id: 'doc-1', data: { lines: [] } });

    const operation = await loadDeclarationOperation(input);

    expect(operation.buyerCountryCode).toBeUndefined();
    expect(operation.buyerType).toBeUndefined();
    expect(mockedPrisma.client.findFirst).not.toHaveBeenCalled();
  });
});
