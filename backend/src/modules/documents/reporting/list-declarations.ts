/**
 * Company-scoped read of every DECLARATION event journaled onto the existing `DocumentAuthorityEvent`
 * table — the "Declarations" screen's own backing query (`GET /documents/declarations`). No new
 * table, no migration: `reporting-runner.ts` already journals a "pt-at" success/rejection there, and
 * `recordTerminalFailure` already journals `report:blocked`/`report:failed` the exact same way — this
 * file is a pure READ, added because nothing exposed that journal at the COMPANY level before (only
 * per-document, via `conformity/authority-events.persistence.ts#listAuthorityEvents`).
 *
 * ## Telling a "declaration" apart from an ordinary conformity poll event
 *
 * `DocumentAuthorityEvent` also carries post-deposit conformity poll results (pdp/ksef/chorus-pro —
 * see that table's own schema comment) — a COMPLETELY different concept: an external platform's
 * opinion about a delivery that already happened, never a tax-authority declaration about the
 * invoice's DATA (see `report-on-send.ts`'s own header on why the two are architectural cousins, never
 * the same thing). The two are told apart by `providerId`: a declaration only ever uses a `providerId`
 * some country's own `reporting/data/*.json` file names — never a hand-maintained list of "the ones I
 * remember", so a future country's reporting fact is picked up automatically, the same "a country is
 * data" discipline every sibling catalog in this module already holds.
 */
import prisma from '@/prisma/prisma.service';

import { Prisma } from '../../../../prisma/generated/prisma/client';
import { resolveCompanyCountryCode } from '../country-policy/country-policy';
import {
  defaultReportingObligationCatalogV2,
  hasChannel,
  ReportingObligationCatalogV2,
} from './obligation-catalog';
import { openEntryOf } from './subject-state';
import { byCodeUnit } from '@/lib/compare';

const PAGE_SIZE = 10;

/** Every provider channel id ANY country's reporting section names - the authoritative boundary
 *  between "a declaration" and "an ordinary conformity poll event" (see this file's own header).
 *  Recomputed on every call, no caching: the same "read straight from these small files, there is no
 *  per-request performance case that would justify a mirror" tradeoff `ReportingObligationCatalogV2`'s
 *  own header already documents, applied here to a derived index rather than the obligations themselves.
 *
 *  Filtered to `dischargedBy === 'provider'` - a `'transport'`-discharged channel's id
 *  names a `transports/transport-registry.ts` id (e.g. France's `"pdp"`), NEVER a genuine
 *  `DeclarationProviderRegistry` one (see `obligation-v2.ts`'s own channel id doc). Collecting it here
 *  unfiltered would make this function's own boundary claim false: PDP's OWN conformity-poll events
 *  already use `"pdp"` as their `providerId` (`conformity/pollers/`) — including it would silently
 *  leak every French PDP delivery confirmation into the Declarations screen as if it were a
 *  tax-authority declaration, exactly the conflation this file's own header warns against. */
export function declarationProviderIds(
  catalog: ReportingObligationCatalogV2 = defaultReportingObligationCatalogV2,
): string[] {
  const ids = new Set<string>();
  for (const countryCode of catalog.countries()) {
    for (const obligation of catalog.obligationsFor(countryCode)) {
      for (const channel of obligation.channels) {
        // An `export` or `manual` channel id names a file format or a step the user takes, never a
        // provider that journals declaration events: the same boundary as `transport` above.
        if (channel.dischargedBy === 'provider') ids.add(channel.id);
      }
    }
  }
  return Array.from(ids);
}

/** The ONE country whose own reporting section names this providerId - shown next to each
 *  declaration so the screen never has to re-derive a country from anything else (the document's own
 *  seller country at declaration time could, in principle, have since changed on the company record;
 *  this names the country the OBLIGATION itself belongs to). `undefined` only if a providerId a
 *  historical event still carries was later removed from every country file — never happens today,
 *  but a real possibility this function does not paper over with a guess. Same `dischargedBy ===
 *  'provider'` filter as `declarationProviderIds` above, for the identical reason: a
 *  `DocumentAuthorityEvent` row this function is ever asked about only ever came from
 *  `reporting-runner.ts`'s own `declare()` call, which never runs for a `'transport'`-discharged
 *  obligation in the first place (see `ReportingObligationCatalogV2.providerObligationsFor`) - so a
 *  transport id never legitimately reaches here, and this filter keeps it that way rather than
 *  trusting the caller. */
function countryCodeForProvider(
  providerId: string,
  catalog: ReportingObligationCatalogV2 = defaultReportingObligationCatalogV2,
): string | undefined {
  return catalog.countries().find((countryCode) => {
    const obligations = catalog.obligationsFor(countryCode);
    return obligations.some((obligation) => hasChannel(obligation, 'provider', providerId));
  });
}

export interface DeclarationListEntry {
  id: string;
  documentId: string;
  typeId: string;
  /** Mirrors `DocumentInstance.displayNumber` — null for a document that somehow never entered
   *  numbering (unreachable for a genuinely SENT/declared invoice, but never assumed). */
  displayNumber: string | null;
  providerId: string;
  countryCode: string | undefined;
  /** The platform/bridge's own status vocabulary — e.g. "ACCEPTED"/"REJECTED" (pt-at), or this
   *  mechanism's own synthetic "report:blocked"/"report:failed" (`report-job.ts`). Shown verbatim,
   *  never translated — same convention as `DocumentAuthorityEvent.statusText` itself. */
  statusCode: string;
  statusText: string | null;
  /** Populated on a rejection/blocked/failed declaration — the human-facing error the screen must
   *  show. Null for a genuine success, which carries no "reason" in the first place. */
  reason: string | null;
  observedAt: Date;
  /** The payment the declaration is about, null for the document itself. */
  payment: { amountMinor: number; currency: string; paidAt: Date; cancelled: boolean } | null;
  /** Who retried or marked it, on those rows only. */
  actorName: string | null;
  /** Whether a person can retry it or mark it done from this row. */
  resolvable: boolean;
}

export interface ListDeclarationsResult {
  declarations: DeclarationListEntry[];
  pageCount: number;
  /** Every DISTINCT statusCode ever journaled for this company's OWN declarations — always computed
   *  over the FULL, unfiltered set (never narrowed by the `status` argument itself), so the filter's
   *  own option list never shrinks the moment a filter is applied. Empty for a company with zero
   *  declarations so far. */
  statusCodes: string[];
  /** Whether the active company's OWN country has ANY reporting obligation declared at all (any fact
   *  in its `reporting/data/*.json` file) — what lets the screen say "no declaration obligation for
   *  this country" plainly, rather than showing a permanently empty list with no explanation.
   *  `undefined` only when the company's own country cannot even be resolved (same "no permissive
   *  guess" posture `country-policy.ts` holds everywhere else). */
  hasObligation: boolean | undefined;
}

/**
 * `page` is 1-indexed (same convention as `clients.service.ts#getClients`); a value below 1 or
 * non-finite falls back to 1, never a negative `skip`. `status`, when given, narrows to an EXACT
 * `statusCode` match — this mechanism's status vocabulary is small and provider-defined (see
 * `DeclarationListEntry.statusCode`'s own comment), never worth a fuzzy match.
 */
export async function listDeclarations(
  companyId: string,
  page: number,
  status: string | undefined,
  catalog: ReportingObligationCatalogV2 = defaultReportingObligationCatalogV2,
): Promise<ListDeclarationsResult> {
  const providerIds = declarationProviderIds(catalog);
  const pageNumber = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
  const skip = (pageNumber - 1) * PAGE_SIZE;

  const where: Prisma.DocumentAuthorityEventWhereInput = {
    companyId,
    providerId: { in: providerIds },
    ...(status ? { statusCode: status } : {}),
  };

  // No country in the ENTIRE codebase has ever declared a reporting obligation with an empty
  // `providerId` in list form — but `providerId: { in: [] }` would still be a well-formed query that
  // simply matches nothing; skipping it outright avoids three round-trips a brand-new checkout with no
  // `reporting/data/*.json` file at all (unreachable today — PT ships one — but not assumed) would
  // otherwise pay for nothing.
  const [rows, total, distinctRows, companyCountryCode] = await Promise.all([
    providerIds.length === 0
      ? Promise.resolve([])
      : prisma.documentAuthorityEvent.findMany({
          where,
          select: {
            id: true,
            documentId: true,
            providerId: true,
            statusCode: true,
            statusText: true,
            reason: true,
            observedAt: true,
            subjectKey: true,
            rawPayload: true,
            document: { select: { typeId: true, displayNumber: true } },
          },
          orderBy: { observedAt: 'desc' },
          skip,
          take: PAGE_SIZE,
        }),
    providerIds.length === 0 ? Promise.resolve(0) : prisma.documentAuthorityEvent.count({ where }),
    providerIds.length === 0
      ? Promise.resolve([])
      : prisma.documentAuthorityEvent.findMany({
          where: { companyId, providerId: { in: providerIds } },
          select: { statusCode: true },
          distinct: ['statusCode'],
        }),
    resolveCompanyCountryCode(companyId),
  ]);

  const [payments, openIds] = await Promise.all([paymentsOf(companyId, rows), openIdsOf(companyId, rows)]);

  return {
    declarations: rows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      typeId: row.document.typeId,
      displayNumber: row.document.displayNumber,
      providerId: row.providerId,
      countryCode: countryCodeForProvider(row.providerId, catalog),
      statusCode: row.statusCode,
      statusText: row.statusText,
      reason: row.reason,
      observedAt: row.observedAt,
      payment: payments.get(row.subjectKey) ?? null,
      actorName: (row.rawPayload as { actor?: { name?: string } } | null)?.actor?.name ?? null,
      resolvable: openIds.has(row.id),
    })),
    pageCount: Math.ceil(total / PAGE_SIZE),
    statusCodes: distinctRows.map((row) => row.statusCode).sort(byCodeUnit),
    hasObligation: companyCountryCode ? catalog.obligationsFor(companyCountryCode).length > 0 : undefined,
  };
}

async function paymentsOf(companyId: string, rows: { subjectKey: string }[]) {
  const ids = rows.map((row) => row.subjectKey).filter(Boolean);
  if (ids.length === 0) return new Map<string, NonNullable<DeclarationListEntry['payment']>>();
  const payments = await prisma.documentPayment.findMany({
    where: { companyId, id: { in: ids } },
    select: {
      id: true,
      amountMinor: true,
      currency: true,
      paidAt: true,
      reversedBy: { select: { id: true } },
    },
  });
  return new Map(
    payments.map(({ id, reversedBy, ...payment }) => [id, { ...payment, cancelled: Boolean(reversedBy) }]),
  );
}

async function openIdsOf(companyId: string, rows: { documentId: string }[]): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const events = await prisma.documentAuthorityEvent.findMany({
    where: { companyId, documentId: { in: rows.map((row) => row.documentId) } },
    select: {
      id: true,
      documentId: true,
      providerId: true,
      subjectKey: true,
      statusCode: true,
      attempt: true,
      createdAt: true,
    },
  });
  const subjects = new Map<string, typeof events>();
  for (const event of events) {
    const key = JSON.stringify([event.documentId, event.providerId, event.subjectKey]);
    subjects.set(key, [...(subjects.get(key) ?? []), event]);
  }
  return new Set([...subjects.values()].flatMap((subject) => openEntryOf(subject)?.id ?? []));
}
