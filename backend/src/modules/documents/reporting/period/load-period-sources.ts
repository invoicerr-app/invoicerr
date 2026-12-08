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
import { linkedCreditNotePricingData } from '../../totals/linked-credit-note';
import { computeDocumentTotals } from '../../totals/compute-totals';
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
  const day =
    typeof raw === 'string' ? raw.slice(0, 10) : raw instanceof Date ? raw.toISOString().slice(0, 10) : '';
  return isDateOnly(day) ? day : undefined;
}

interface Pricing {
  descriptor: DocumentTypeDescriptor;
  data: Record<string, unknown>;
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
type BuyerRow = Prisma.ClientGetPayload<{ select: typeof BUYER_SELECT }>;

const ARTICLE_SELECT = { id: true, type: true } as const satisfies Prisma.ArticleSelect;
type ArticleRow = Prisma.ArticleGetPayload<{ select: typeof ARTICLE_SELECT }>;

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export async function loadPeriodSources(
  companyId: string,
  obligation: ReportingObligation,
  periodKeys: string[],
): Promise<Map<string, PeriodSource>> {
  const timing = obligation.timing;
  const sources = new Map<string, PeriodSource>();
  if (!timing || !('period' in timing) || periodKeys.length === 0) return sources;
  const kind = timing.period;
  const wanted = new Set(periodKeys);

  const candidates: { document: DocumentInstanceResult; periodKey: string; issueDate: string }[] = [];
  for (const typeId of obligation.scope.documentTypes) {
    const documents = await listAllDocuments(companyId, { typeId, status: [...ISSUED_INVOICE_STATUSES] });
    for (const document of documents) {
      const issueDate = issueDateOf(document);
      if (!issueDate) continue;
      const periodKey = periodKeyOf(kind, issueDate);
      if (wanted.has(periodKey)) candidates.push({ document, periodKey, issueDate });
    }
  }
  if (candidates.length === 0) return sources;

  const correctedInvoiceIds = candidates
    .filter(({ document }) => document.typeId === 'credit-note')
    .map(({ document }) => stringField((document.data ?? {}) as Record<string, unknown>, 'invoice'))
    .filter((id): id is string => id !== undefined);
  const invoices = new Map(
    (await findOwnedDocumentsByIds(companyId, correctedInvoiceIds)).map((invoice) => [invoice.id, invoice]),
  );

  const priced = candidates.map((candidate) => {
    const data = (candidate.document.data ?? {}) as Record<string, unknown>;
    const invoiceId = candidate.document.typeId === 'credit-note' ? stringField(data, 'invoice') : undefined;
    let pricing: Pricing | undefined;
    if (candidate.document.typeId !== 'credit-note') {
      pricing = { descriptor: INVOICE_DESCRIPTOR, data };
    } else if (!invoiceId) {
      pricing = { descriptor: CREDIT_NOTE_DESCRIPTOR, data };
    } else {
      const invoice = invoices.get(invoiceId);
      if (invoice) {
        pricing = {
          descriptor: INVOICE_DESCRIPTOR,
          data: linkedCreditNotePricingData(data, (invoice.data ?? {}) as Record<string, unknown>),
        };
      }
    }
    return { ...candidate, pricing };
  });

  const clientIds = [
    ...new Set(
      priced
        .map(({ pricing }) => (pricing ? stringField(pricing.data, 'client') : undefined))
        .filter((id): id is string => id !== undefined),
    ),
  ];
  const articleIds = [
    ...new Set(
      priced
        .flatMap(({ pricing }) => {
          const rows = pricing?.data.lines;
          return Array.isArray(rows)
            ? (rows as Record<string, unknown>[]).map((row) => stringField(row ?? {}, 'articleId'))
            : [];
        })
        .filter((id): id is string => id !== undefined),
    ),
  ];

  // Each query is typed on its own, from its own select: inferred inside one mixed Promise.all tuple,
  // the Prisma payloads collapsed to `{}` under the production build (TS2345/TS2339).
  const clientsQuery: Promise<BuyerRow[]> = prisma.client.findMany({
    where: { id: { in: clientIds }, companyId },
    select: BUYER_SELECT,
  });
  const articlesQuery: Promise<ArticleRow[]> = prisma.article.findMany({
    where: { id: { in: articleIds }, companyId },
    select: ARTICLE_SELECT,
  });
  const sellerCountryCode = await resolveCompanyCountryCode(companyId);
  const companyProfile = await resolveCompanyProfile(companyId);
  const clients = await clientsQuery;
  const articles = await articlesQuery;
  const clientById = new Map(clients.map((client) => [client.id, client]));
  const natureByArticle = new Map<string, LineNature>();
  for (const article of articles) {
    const nature = natureOfArticle(article.type);
    if (nature) natureByArticle.set(article.id, nature);
  }
  const profile = companyProfile as Record<string, string>;

  for (const { document, periodKey, issueDate, pricing } of priced) {
    const source = sources.get(periodKey) ?? { documents: [], undetermined: [] };
    sources.set(periodKey, source);
    const label = document.displayNumber ?? document.id;
    const undetermined = (reason: string) =>
      source.undetermined.push({ documentId: document.id, label, reason });

    if (!pricing) {
      undetermined('The invoice this credit note corrects cannot be found.');
      continue;
    }
    const totals = computeDocumentTotals(pricing.descriptor, pricing.data);
    const currency = totals.currency ?? stringField(pricing.data, 'currency');
    if (!currency) {
      undetermined('The document has no currency.');
      continue;
    }

    const lineRows = Array.isArray(pricing.data.lines)
      ? (pricing.data.lines as Record<string, unknown>[])
      : [];
    const natures = totals.lines.map((_, index) => {
      const articleId = stringField(lineRows[index] ?? {}, 'articleId');
      return articleId ? natureByArticle.get(articleId) : undefined;
    });

    const clientId = stringField(pricing.data, 'client');
    const client = clientId ? clientById.get(clientId) : undefined;
    const issuedClient = client ? withIssuedBuyerIdentifiers(client, document) : undefined;
    const buyerCountryCode = client
      ? client.countryCode || guessCountryCode(client.country ?? undefined) || undefined
      : undefined;

    const operation: DeclarationOperation = {
      kind: 'invoice',
      sellerCountryCode,
      buyerType: (client?.type as DeclarationOperation['buyerType']) ?? undefined,
      buyerCountryCode: buyerCountryCode?.toUpperCase(),
      documentIssueDate: issueDate,
      companyProfile: profile,
      vatOnCollection: !isFranchiseSeller(profile) && profile.vatDebitsOption !== 'EXERCISED',
      lineNatures: natures.every((nature) => nature !== undefined) ? (natures as LineNature[]) : undefined,
      lineVatRatePercents: totals.lines.map((line) => line.vatRatePercent),
    };
    const verdict = classifyObligation(obligation, operation);
    if (verdict.status === 'out') continue;
    if (verdict.status === 'undetermined') {
      undetermined(verdict.reason);
      continue;
    }

    const aggregationDocument: AggregationDocument = {
      documentId: document.id,
      label,
      sign: document.typeId === 'credit-note' ? -1 : 1,
      currency,
      buyerVatId: getIdentifier(issuedClient, 'VAT'),
      buyerCountryCode: buyerCountryCode?.toUpperCase(),
      lines: totals.lines.map((line, index) => ({
        nature: natures[index],
        netMinor: line.netMinor,
        vatMinor: line.vatMinor,
        grossMinor: line.grossMinor,
      })),
      ...(document.vatNationalCurrency
        ? {
            frozenConversion: {
              currency: document.vatNationalCurrency,
              taxableMinor: document.vatNationalCurrencyTaxableMinor,
              vatMinor: document.vatNationalCurrencyVatMinor,
            },
          }
        : {}),
    };
    source.documents.push(aggregationDocument);
  }
  return sources;
}
