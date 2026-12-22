/**
 * Reads the issued documents of each requested period of an obligation and turns them into the
 * `PeriodSource` the pure aggregation counts: priced like the PDF and the e-invoicing files price them
 * (a linked credit note through the invoice it corrects), classified against the obligation by the same
 * `classifyObligation` the per-document triggers use, and dated on the issue date.
 *
 * Documents are read once per type and bucketed by period, so listing twelve periods costs the same
 * reads as listing one.
 */
import prisma from '@/prisma/prisma.service';
import { guessCountryCode } from '@/utils/country-name-to-iso';
import { getIdentifier } from '@/utils/entity-identifiers';

import { Prisma } from '../../../../../prisma/generated/prisma/client';
import { withIssuedBuyerIdentifiers } from '../../buyer-identifiers/frozen-buyer-identifiers';
import { resolveCompanyCountryCode, resolveCompanyProfile } from '../../country-policy/country-policy';
import { buildCreditNoteDescriptor } from '../../descriptors/credit-note.descriptor';
import { buildInvoiceDescriptor } from '../../descriptors/invoice.descriptor';
import { DocumentInstanceResult, DocumentTypeDescriptor } from '../../descriptors/types';
import { findOwnedDocumentsByIds, listAllDocuments } from '../../persistence';
import { ISSUED_INVOICE_STATUSES } from '../../settlement/unsettled-invoices';
import { defaultTaxUnionRegistry } from '../../tax/tax-unions/registry';
import { linkedCreditNotePricingData } from '../../totals/linked-credit-note';
import { computeDocumentTotals, totalsRuleOf, ComputeTotalsOptions } from '../../totals/compute-totals';
import { classifyObligation, DeclarationOperation, isFranchiseSeller, LineNature } from '../classify';
import { isDateOnly } from '../date-only';
import { ReportingObligation } from '../obligation-v2';
import { natureOfArticle } from '../operation-context';
import { AggregationDocument, PeriodSource } from './aggregate';
import { periodKeyOf } from './period-calendar';

const INVOICE_DESCRIPTOR = buildInvoiceDescriptor();
const CREDIT_NOTE_DESCRIPTOR = buildCreditNoteDescriptor();

function issueDateOf(document: DocumentInstanceResult): string | undefined {
  const raw = (document.data as Record<string, unknown> | null)?.issueDate;
  let day = '';
  if (typeof raw === 'string') day = raw.slice(0, 10);
  else if (raw instanceof Date) day = raw.toISOString().slice(0, 10);
  return isDateOnly(day) ? day : undefined;
}

interface Pricing {
  descriptor: DocumentTypeDescriptor;
  data: Record<string, unknown>;
  rule: ComputeTotalsOptions;
}

interface Candidate {
  document: DocumentInstanceResult;
  periodKey: string;
  issueDate: string;
}

interface PricedCandidate extends Candidate {
  pricing: Pricing | undefined;
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function dataOf(document: { data?: unknown }): Record<string, unknown> {
  return (document.data ?? {}) as Record<string, unknown>;
}

function lineRowsOf(data: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(data.lines) ? (data.lines as Record<string, unknown>[]) : [];
}

function definedUnique(values: (string | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => value !== undefined))];
}

/** Issued documents of the obligation's types whose issue date falls in one of the wanted periods. */
async function loadCandidates(
  companyId: string,
  obligation: ReportingObligation,
  kind: Parameters<typeof periodKeyOf>[0],
  wanted: Set<string>,
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  for (const typeId of obligation.scope.documentTypes) {
    const documents = await listAllDocuments(companyId, { typeId, status: [...ISSUED_INVOICE_STATUSES] });
    for (const document of documents) {
      const issueDate = issueDateOf(document);
      if (!issueDate) continue;
      const periodKey = periodKeyOf(kind, issueDate);
      if (wanted.has(periodKey)) candidates.push({ document, periodKey, issueDate });
    }
  }
  return candidates;
}

/**
 * How a document is priced: a linked credit note through the invoice it corrects, undefined when that
 * invoice is missing.
 */
function pricingOf(
  document: DocumentInstanceResult,
  invoices: Map<string, { data?: unknown; linePriceRoundedFirst?: boolean }>,
): Pricing | undefined {
  const data = dataOf(document);
  if (document.typeId !== 'credit-note') {
    return { descriptor: INVOICE_DESCRIPTOR, data, rule: totalsRuleOf(document) };
  }
  const invoiceId = stringField(data, 'invoice');
  if (!invoiceId) return { descriptor: CREDIT_NOTE_DESCRIPTOR, data, rule: totalsRuleOf(document) };
  const invoice = invoices.get(invoiceId);
  if (!invoice) return undefined;
  return {
    descriptor: INVOICE_DESCRIPTOR,
    data: linkedCreditNotePricingData(data, dataOf(invoice)),
    rule: totalsRuleOf(invoice),
  };
}

async function priceCandidates(companyId: string, candidates: Candidate[]): Promise<PricedCandidate[]> {
  const correctedInvoiceIds = candidates
    .filter(({ document }) => document.typeId === 'credit-note')
    .map(({ document }) => stringField(dataOf(document), 'invoice'))
    .filter((id): id is string => id !== undefined);
  const invoices = new Map<string, { data?: unknown; linePriceRoundedFirst?: boolean }>(
    (await findOwnedDocumentsByIds(companyId, correctedInvoiceIds)).map((invoice) => [invoice.id, invoice]),
  );
  return candidates.map((candidate) => ({ ...candidate, pricing: pricingOf(candidate.document, invoices) }));
}

const BUYER_SELECT = {
  id: true,
  type: true,
  country: true,
  countryCode: true,
  partyIdentifiers: {
    select: { scheme: true, value: true, validationStatus: true, validatedAt: true, validationSource: true },
  },
} as const satisfies Prisma.ClientSelect;
type LoadedClient = Prisma.ClientGetPayload<{ select: typeof BUYER_SELECT }>;

const ARTICLE_SELECT = { id: true, type: true } as const satisfies Prisma.ArticleSelect;
type LoadedArticle = Prisma.ArticleGetPayload<{ select: typeof ARTICLE_SELECT }>;

function loadClients(companyId: string, clientIds: string[]): Promise<LoadedClient[]> {
  return prisma.client.findMany({ where: { id: { in: clientIds }, companyId }, select: BUYER_SELECT });
}

function loadArticles(companyId: string, articleIds: string[]): Promise<LoadedArticle[]> {
  return prisma.article.findMany({ where: { id: { in: articleIds }, companyId }, select: ARTICLE_SELECT });
}

/** Everything shared by all documents of one load: seller, clients and article natures. */
interface LoadContext {
  obligation: ReportingObligation;
  sellerCountryCode: DeclarationOperation['sellerCountryCode'];
  profile: Record<string, string>;
  clientById: Map<string, LoadedClient>;
  natureByArticle: Map<string, LineNature>;
}

async function loadContext(
  companyId: string,
  obligation: ReportingObligation,
  priced: PricedCandidate[],
): Promise<LoadContext> {
  const clientIds = definedUnique(
    priced.map(({ pricing }) => (pricing ? stringField(pricing.data, 'client') : undefined)),
  );
  const articleIds = definedUnique(
    priced.flatMap(({ pricing }) =>
      pricing ? lineRowsOf(pricing.data).map((row) => stringField(row ?? {}, 'articleId')) : [],
    ),
  );
  // Each query is typed on its own: inferred inside one mixed Promise.all tuple, the Prisma payloads
  // collapsed to `{}` under the production build (TS2345/TS2339).
  const clientsQuery = loadClients(companyId, clientIds);
  const articlesQuery = loadArticles(companyId, articleIds);
  const sellerCountryCode = await resolveCompanyCountryCode(companyId);
  const companyProfile = await resolveCompanyProfile(companyId);
  const clients = await clientsQuery;
  const articles = await articlesQuery;
  const natureByArticle = new Map<string, LineNature>();
  for (const article of articles) {
    const nature = natureOfArticle(article.type);
    if (nature) natureByArticle.set(article.id, nature);
  }
  return {
    obligation,
    sellerCountryCode,
    profile: companyProfile as Record<string, string>,
    clientById: new Map(clients.map((client) => [client.id, client])),
    natureByArticle,
  };
}

function buyerCountryCodeOf(client: LoadedClient | undefined): string | undefined {
  if (!client) return undefined;
  return (client.countryCode || guessCountryCode(client.country ?? undefined) || undefined)?.toUpperCase();
}

function frozenConversionOf(document: DocumentInstanceResult): Pick<AggregationDocument, 'frozenConversion'> {
  if (!document.vatNationalCurrency) return {};
  return {
    frozenConversion: {
      currency: document.vatNationalCurrency,
      taxableMinor: document.vatNationalCurrencyTaxableMinor,
      vatMinor: document.vatNationalCurrencyVatMinor,
    },
  };
}

/**
 * Turns one priced candidate into what the aggregation counts: a document, a reason it cannot be
 * counted, or null when the obligation does not apply to it.
 */
function toAggregationDocument(
  { document, issueDate, pricing }: PricedCandidate,
  label: string,
  context: LoadContext,
): AggregationDocument | string | null {
  if (!pricing) return 'The invoice this credit note corrects cannot be found.';
  const totals = computeDocumentTotals(pricing.descriptor, pricing.data, pricing.rule);
  const currency = totals.currency ?? stringField(pricing.data, 'currency');
  if (!currency) return 'The document has no currency.';

  const lineRows = lineRowsOf(pricing.data);
  const natures = totals.lines.map((_, index) => {
    const articleId = stringField(lineRows[index] ?? {}, 'articleId');
    return articleId ? context.natureByArticle.get(articleId) : undefined;
  });

  const clientId = stringField(pricing.data, 'client');
  const client = clientId ? context.clientById.get(clientId) : undefined;
  const buyerCountryCode = buyerCountryCodeOf(client);
  const { profile, sellerCountryCode } = context;
  const sellerUnion = sellerCountryCode ? defaultTaxUnionRegistry.taxUnionOf(sellerCountryCode) : null;
  const buyerInSellerTaxUnion =
    sellerCountryCode && buyerCountryCode
      ? sellerUnion !== null && sellerUnion === defaultTaxUnionRegistry.taxUnionOf(buyerCountryCode)
      : undefined;

  const operation: DeclarationOperation = {
    kind: 'invoice',
    sellerCountryCode: context.sellerCountryCode,
    buyerType: (client?.type as DeclarationOperation['buyerType']) ?? undefined,
    buyerCountryCode,
    buyerInSellerTaxUnion,
    documentIssueDate: issueDate,
    companyProfile: profile,
    vatOnCollection: !isFranchiseSeller(profile) && profile.vatDebitsOption !== 'EXERCISED',
    lineNatures: natures.every((nature) => nature !== undefined) ? (natures as LineNature[]) : undefined,
    lineVatRatePercents: totals.lines.map((line) => line.vatRatePercent),
  };
  const verdict = classifyObligation(context.obligation, operation);
  if (verdict.status === 'out') return null;
  if (verdict.status === 'undetermined') return verdict.reason;

  const issuedClient = client ? withIssuedBuyerIdentifiers(client, document) : undefined;
  return {
    documentId: document.id,
    label,
    sign: document.typeId === 'credit-note' ? -1 : 1,
    currency,
    buyerVatId: getIdentifier(issuedClient, 'VAT'),
    buyerCountryCode,
    lines: totals.lines.map((line, index) => ({
      nature: natures[index],
      netMinor: line.netMinor,
      vatMinor: line.vatMinor,
      grossMinor: line.grossMinor,
    })),
    ...frozenConversionOf(document),
  };
}

export async function loadPeriodSources(
  companyId: string,
  obligation: ReportingObligation,
  periodKeys: string[],
): Promise<Map<string, PeriodSource>> {
  const timing = obligation.timing;
  const sources = new Map<string, PeriodSource>();
  if (!timing || !('period' in timing) || periodKeys.length === 0) return sources;

  const candidates = await loadCandidates(companyId, obligation, timing.period, new Set(periodKeys));
  if (candidates.length === 0) return sources;
  const priced = await priceCandidates(companyId, candidates);
  const context = await loadContext(companyId, obligation, priced);

  for (const candidate of priced) {
    const source = sources.get(candidate.periodKey) ?? { documents: [], undetermined: [] };
    sources.set(candidate.periodKey, source);
    const label = candidate.document.displayNumber ?? candidate.document.id;
    const result = toAggregationDocument(candidate, label, context);
    if (typeof result === 'string') {
      source.undetermined.push({ documentId: candidate.document.id, label, reason: result });
    } else if (result) {
      source.documents.push(result);
    }
  }
  return sources;
}
