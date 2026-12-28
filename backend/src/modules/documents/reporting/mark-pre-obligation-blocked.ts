/**
 * Settles the `report:blocked` rows journaled for documents issued before the reporting obligation
 * started: each gets a `report:not-required` row beside it. The journal stays append-only, and its
 * unique index makes a second pass, or a concurrent one, add nothing.
 */
import prisma from '@/prisma/prisma.service';

import type { Prisma } from '../../../../prisma/generated/prisma/client';
import type { CompanyProfileValues } from '../company-profile/schema';
import { resolveCompanyProfile } from '../country-policy/country-policy';
import { issuedBeforeObligationReason } from './classify';
import { declarationProviderIds } from './list-declarations';
import { defaultReportingObligationCatalogV2 } from './obligation-catalog';
import { issueDateOf } from './operation-context';
import {
  REPORT_BLOCKED_STATUS_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_NOT_REQUIRED_STATUS_CODE,
} from './report-job';

const BATCH_SIZE = 200;

interface BlockedRow {
  id: string;
  companyId: string;
  documentId: string;
  providerId: string;
  subjectKey: string;
  document: { typeId: string; data: unknown };
}

type ReadProfile = (companyId: string) => Promise<CompanyProfileValues>;

const subjectOf = (row: Pick<BlockedRow, 'documentId' | 'providerId' | 'subjectKey'>): string =>
  JSON.stringify([row.documentId, row.providerId, row.subjectKey]);

/** The subjects of these rows that were already declared or settled: anything but a block or a failure. */
async function answeredSubjects(rows: BlockedRow[]): Promise<Set<string>> {
  const answered = await prisma.documentAuthorityEvent.findMany({
    where: {
      documentId: { in: rows.map((row) => row.documentId) },
      statusCode: { notIn: [REPORT_BLOCKED_STATUS_CODE, REPORT_FAILED_STATUS_CODE] },
    },
    select: { documentId: true, providerId: true, subjectKey: true },
  });
  return new Set(answered.map(subjectOf));
}

/** Why no obligation can cover this row's document, or undefined when one still could. */
function notRequiredReason(row: BlockedRow, companyProfile: CompanyProfileValues): string | undefined {
  const obligations = defaultReportingObligationCatalogV2.obligationsForProvider(
    row.providerId,
    row.document.typeId,
  );
  const operation = {
    documentIssueDate: issueDateOf((row.document.data ?? {}) as Record<string, unknown>),
    companyProfile: companyProfile as Record<string, string>,
  };
  const reasons = obligations.map((obligation) => issuedBeforeObligationReason(obligation, operation));
  return reasons.every(Boolean) ? reasons[0] : undefined;
}

/** Returns how many entries were added. A row that cannot be read is reported and skipped. */
export async function markPreObligationBlockedDeclarations(
  onRowError: (documentId: string, error: unknown) => void,
  readProfile: ReadProfile = resolveCompanyProfile,
): Promise<number> {
  const profiles = new Map<string, Promise<CompanyProfileValues>>();
  const profileOf = (companyId: string) => {
    const profile = profiles.get(companyId) ?? readProfile(companyId);
    profiles.set(companyId, profile);
    return profile;
  };

  let added = 0;
  let cursor: string | undefined;
  for (;;) {
    // Annotated: the cursor comes from these rows, which leaves the inferred type circular.
    const rows: BlockedRow[] = await prisma.documentAuthorityEvent.findMany({
      where: {
        statusCode: REPORT_BLOCKED_STATUS_CODE,
        providerId: { in: declarationProviderIds() },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      select: {
        id: true,
        companyId: true,
        documentId: true,
        providerId: true,
        subjectKey: true,
        document: { select: { typeId: true, data: true } },
      },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
    });
    if (rows.length === 0) return added;

    const answered = await answeredSubjects(rows);
    const entries: Prisma.DocumentAuthorityEventCreateManyInput[] = [];
    for (const row of rows) {
      if (answered.has(subjectOf(row))) continue;
      try {
        const reason = notRequiredReason(row, await profileOf(row.companyId));
        if (!reason) continue;
        const { companyId, documentId, providerId, subjectKey } = row;
        entries.push({
          companyId,
          documentId,
          providerId,
          subjectKey,
          statusCode: REPORT_NOT_REQUIRED_STATUS_CODE,
          reason,
          observedAt: new Date(),
        });
      } catch (error) {
        onRowError(row.documentId, error);
      }
    }
    // The unique index drops an entry another process added in the meantime.
    if (entries.length > 0) {
      const { count } = await prisma.documentAuthorityEvent.createMany({
        data: entries,
        skipDuplicates: true,
      });
      added += count;
    }
    if (rows.length < BATCH_SIZE) return added;
    cursor = rows[rows.length - 1].id;
  }
}
