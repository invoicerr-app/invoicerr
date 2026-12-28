/**
 * Settles the `report:blocked` rows journaled for documents issued before the reporting obligation
 * started: each gets a `report:not-required` row beside it. The journal stays append-only, and its
 * unique index makes a second pass, or a concurrent one, add nothing.
 */
import prisma from '@/prisma/prisma.service';

import { journalSyntheticEvent } from '../conformity/authority-events.persistence';
import { issuedBeforeObligationReason } from './classify';
import { declarationProviderIds } from './list-declarations';
import { defaultReportingObligationCatalogV2 } from './obligation-catalog';
import { loadDeclarationOperation } from './operation-context';
import {
  REPORT_BLOCKED_STATUS_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_NOT_REQUIRED_STATUS_CODE,
} from './report-job';

const BATCH_SIZE = 200;

interface BlockedRow {
  companyId: string;
  documentId: string;
  providerId: string;
  subjectKey: string;
  document: { typeId: string };
}

async function settle(row: BlockedRow): Promise<number> {
  const { companyId, documentId, providerId, subjectKey } = row;
  // Anything but a block or a failure means the subject was already answered or settled.
  const answered = await prisma.documentAuthorityEvent.findFirst({
    where: {
      companyId,
      documentId,
      providerId,
      subjectKey,
      statusCode: { notIn: [REPORT_BLOCKED_STATUS_CODE, REPORT_FAILED_STATUS_CODE] },
    },
    select: { id: true },
  });
  if (answered) return 0;

  const obligations = defaultReportingObligationCatalogV2.obligationsForProvider(
    providerId,
    row.document.typeId,
  );
  if (obligations.length === 0) return 0;
  const operation = await loadDeclarationOperation({
    companyId,
    typeId: row.document.typeId,
    documentId,
  });
  const reasons = obligations.map((obligation) => issuedBeforeObligationReason(obligation, operation));
  // One obligation that could still cover the document keeps the block.
  const reason = reasons[0];
  if (!reason || reasons.some((other) => !other)) return 0;

  return journalSyntheticEvent(
    companyId,
    documentId,
    providerId,
    REPORT_NOT_REQUIRED_STATUS_CODE,
    reason,
    undefined,
    subjectKey,
  );
}

/** Returns how many entries were added. A row that cannot be read is reported and skipped. */
export async function markPreObligationBlockedDeclarations(
  onRowError: (documentId: string, error: unknown) => void,
): Promise<number> {
  let added = 0;
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.documentAuthorityEvent.findMany({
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
        document: { select: { typeId: true } },
      },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
    });
    for (const row of rows) {
      try {
        added += await settle(row);
      } catch (error) {
        onRowError(row.documentId, error);
      }
    }
    if (rows.length < BATCH_SIZE) return added;
    cursor = rows[rows.length - 1].id;
  }
}
