/**
 * Reads the four facts `classify.ts` compares against country data: the seller's country and
 * resolved company profile, the buyer's type and country, the document's issue date, and the nature
 * of its lines. Kept apart from the pure classifier so the rules stay testable without a database,
 * and apart from the runner so the send trigger and the report job classify an operation the same
 * way (the same context is rebuilt at each call, never cached across a retry).
 */
import prisma from '@/prisma/prisma.service';
import { guessCountryCode } from '@/utils/country-name-to-iso';

import { resolveCompanyCountryCode, resolveCompanyProfile } from '../country-policy/country-policy';
import { extractSupplyType } from '../formats/semantic/supply-type';
import { findOwnedDocument } from '../persistence';
import { resolveLinkedCreditNote } from '../totals/linked-credit-note';
import { DeclarationOperation, isFranchiseSeller, LineNature } from './classify';

/** `ItemType` is the articles module's own enum; read as strings here so this file never depends on
 *  the generated Prisma enum's spelling. */
export function natureOfArticle(type: string | undefined): LineNature | undefined {
  if (type === 'SERVICE') return 'service';
  if (type === 'PRODUCT') return 'goods';
  return undefined;
}

function natureOfSupplyType(value: unknown): LineNature | undefined {
  const supplyType = extractSupplyType(value);
  if (!supplyType) return undefined;
  return supplyType === 'GOODS' ? 'goods' : 'service';
}

export function issueDateOf(data: Record<string, unknown>): string {
  const raw = data.issueDate;
  if (typeof raw === 'string' && raw.trim()) return raw.slice(0, 10);
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  return '';
}

/**
 * The nature of one line: its article decides, else the supply type declared on the line. Shared with the
 * period declarations (`period/load-period-sources.ts`), so a line is never goods on one path and unknown
 * on the other.
 */
export function lineNatureOf(
  line: Record<string, unknown> | undefined,
  articleNature: ReadonlyMap<string, LineNature>,
): LineNature | undefined {
  const articleId = typeof line?.articleId === 'string' ? line.articleId : undefined;
  return (articleId ? articleNature.get(articleId) : undefined) ?? natureOfSupplyType(line?.supplyType);
}

/**
 * The nature of every line, in order, or `undefined` when there is no line or when any line cannot be
 * resolved (`lineNatureOf`). Never default it to goods: a payment declaration on a service invoice would
 * then be silently skipped.
 */
export function lineNaturesOf(
  lineRows: Record<string, unknown>[],
  articleNature: ReadonlyMap<string, LineNature>,
): LineNature[] | undefined {
  if (lineRows.length === 0) return undefined;
  const natures: LineNature[] = [];
  for (const line of lineRows) {
    const nature = lineNatureOf(line, articleNature);
    if (!nature) return undefined;
    natures.push(nature);
  }
  return natures;
}

function buyerCountryCodeOf(
  client: { country: string | null; countryCode: string | null } | null,
): string | undefined {
  if (!client) return undefined;
  return client.countryCode || guessCountryCode(client.country ?? undefined) || undefined;
}

export interface OperationContextInput {
  companyId: string;
  typeId: string;
  documentId: string;
  kind?: 'invoice' | 'payment';
  payment?: { amountMinor: number; paidAt: string };
}

export async function loadDeclarationOperation(input: OperationContextInput): Promise<DeclarationOperation> {
  const document = await findOwnedDocument(input.companyId, input.typeId, input.documentId);
  const ownData = (document.data ?? {}) as Record<string, unknown>;
  // A linked credit note names no client and no lines of its own: its buyer and the lines it corrects
  // come from the corrected invoice, while its issue date stays its own.
  const linked =
    input.typeId === 'credit-note' ? await resolveLinkedCreditNote(input.companyId, ownData) : null;
  const data = linked ? { ...ownData, ...linked.pricingData, issueDate: ownData.issueDate } : ownData;

  const clientId = typeof data.client === 'string' && data.client ? data.client : undefined;
  const lineRows = Array.isArray(data.lines) ? (data.lines as Record<string, unknown>[]) : [];

  const articleIds = [
    ...new Set(
      lineRows
        .map((line) => (typeof line?.articleId === 'string' ? line.articleId : undefined))
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  const [sellerCountryCode, companyProfile, client, articles] = await Promise.all([
    resolveCompanyCountryCode(input.companyId),
    resolveCompanyProfile(input.companyId),
    clientId
      ? prisma.client.findFirst({
          where: { id: clientId, companyId: input.companyId },
          select: { type: true, country: true, countryCode: true },
        })
      : Promise.resolve(null),
    articleIds.length > 0
      ? prisma.article.findMany({
          where: { id: { in: articleIds }, companyId: input.companyId },
          select: { id: true, type: true },
        })
      : Promise.resolve([]),
  ]);

  const articleNature = new Map<string, LineNature>();
  for (const article of articles) {
    const nature = natureOfArticle(article.type);
    if (nature) articleNature.set(article.id, nature);
  }

  const lineNatures = lineNaturesOf(lineRows, articleNature);
  const buyerCountryCode = buyerCountryCodeOf(client);

  return {
    kind: input.kind ?? 'invoice',
    sellerCountryCode,
    buyerType: (client?.type as DeclarationOperation['buyerType']) ?? undefined,
    buyerCountryCode: buyerCountryCode?.toUpperCase(),
    documentIssueDate: issueDateOf(data),
    companyProfile: companyProfile as Record<string, string>,
    vatOnCollection: !isFranchiseSeller(companyProfile) && companyProfile.vatDebitsOption !== 'EXERCISED',
    lineNatures,
    payment: input.payment,
  };
}
