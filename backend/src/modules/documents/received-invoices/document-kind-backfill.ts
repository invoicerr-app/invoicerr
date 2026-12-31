/**
 * Reads the kind of the received documents recorded before it was kept, from their stored original
 * file: the reception sweep skips deposits it has already imported, so nothing else would correct them.
 */
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';

import { documentTypeWarnings } from './document-type-warnings';
import { extractReceivedInvoiceFields } from './extraction';
import { readInboundFile } from './storage';

const BATCH_SIZE = 100;

interface Candidate {
  id: string;
  companyId: string;
  fileRef: string;
  fileName: string | null;
  fileMime: string | null;
}

export async function backfillReceivedDocumentKinds(): Promise<{
  creditNotes: number;
  failed: number;
  missing: number;
}> {
  const summary = { creditNotes: 0, failed: 0, missing: 0 };
  let cursor = '';
  for (;;) {
    const rows = await prisma.$queryRaw<Candidate[]>`
      SELECT "id", "companyId", "data"->>'fileRef' AS "fileRef", "data"->>'fileName' AS "fileName",
        "data"->>'fileMime' AS "fileMime"
      FROM "DocumentInstance"
      WHERE "typeId" = 'received-invoice' AND "id" > ${cursor}
        AND "data"->>'fileRef' IS NOT NULL
        AND "data"->>'documentKind' IS NULL
        AND "data"->>'documentKindChecked' IS NULL
      ORDER BY "id"
      LIMIT ${BATCH_SIZE}
    `;
    for (const row of rows) {
      cursor = row.id;
      try {
        const mime = row.fileMime ?? 'application/octet-stream';
        const bytes = await readInboundFile(row.companyId, row.fileRef, mime);
        // Not marked: a file that is missing today may be back after a storage fix.
        if (!bytes) {
          summary.missing++;
          continue;
        }
        const { fields } = await extractReceivedInvoiceFields(bytes, mime, row.fileName ?? '');
        const { documentKind, documentTypeCode } = fields;
        const patch = {
          documentKindChecked: true,
          ...(documentKind ? { documentKind, documentKindFromSupplierXml: true } : {}),
          ...(documentTypeCode ? { documentTypeCode } : {}),
          documentTypeWarnings: documentTypeWarnings({ documentKind, documentTypeCode }),
        };
        // Merged in the database, so a save made meanwhile is not overwritten.
        await prisma.$executeRaw`
          UPDATE "DocumentInstance" SET "data" = "data" || ${JSON.stringify(patch)}::jsonb
          WHERE "id" = ${row.id} AND "data"->>'documentKind' IS NULL
        `;
        if (documentKind === 'credit-note') summary.creditNotes++;
      } catch {
        summary.failed++;
      }
    }
    if (rows.length < BATCH_SIZE) return summary;
  }
}

@Injectable()
export class ReceivedDocumentKindBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReceivedDocumentKindBackfillService.name);

  onApplicationBootstrap(): void {
    // Not awaited: it reads one file per record, and must not hold the boot.
    void this.run();
  }

  async run(): Promise<void> {
    try {
      const { creditNotes, failed, missing } = await backfillReceivedDocumentKinds();
      if (creditNotes > 0) this.logger.log(`Marked ${creditNotes} received document(s) as credit notes.`);
      if (failed > 0) this.logger.warn(`${failed} received document(s) not checked, retried at next boot.`);
      if (missing > 0) this.logger.warn(`${missing} original file(s) missing, retried at next boot.`);
    } catch (error) {
      this.logger.error(
        `Received document kind backfill failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
