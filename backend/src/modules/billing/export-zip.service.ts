/**
 * Builds the full-data zip mailed to the owner when a subscription enters `ZIPPED`. Existing exports
 * were not reusable: accounting export is a ledger view and `archive/` only holds legally archived
 * sent documents, so this dumps JSON plus a PDF (when renderable) for every document.
 *
 * The archive is streamed with byte and time caps: an oversized attachment would fail to send and the
 * hourly sweep would rebuild it forever.
 */
import { Injectable } from '@nestjs/common';
import { createWriteStream } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { createTempWorkspace } from '@/lib/temp-workspace';
// `jszip` uses `export =`: the default import breaks under ts-jest and the namespace import fails
// `tsc`, so `import = require` is the only form that works for both.
import JSZip = require('jszip');

import { DocumentsService } from '../documents/documents.service';
import { listAllDocuments } from '../documents/persistence';
import { MAX_CONCURRENT_RENDERS } from '../documents/rendering/render-pdf';
import { readInboundFile } from '../documents/received-invoices/storage';
import { sanitizeFileName } from '../documents/received-invoices/upload-validation';
import { logger } from '@/logger/logger.service';
import { MailAttachment } from '@/mail/types';

/** The one name the company data export carries, whichever path hands it over: mailed on company
 *  deletion (`danger.service.ts`), on request (`companies.service.ts`), by the `ZIPPED` sweep
 *  (`billing-lifecycle-sweep-runner.ts`), or streamed as a download (`companies.controller.ts`). The
 *  frontend's own copy (`data-export.settings.tsx`) and the specs keep the literal on purpose. */
export const EXPORT_ZIP_FILENAME = 'invoicerr-export.zip';

/** The mail attachment for a zip built by `BillingExportService.buildCompanyZip`. */
export function exportZipAttachment(zip: Buffer): MailAttachment {
  return { filename: EXPORT_ZIP_FILENAME, content: zip, contentType: 'application/zip' };
}

/** Well below the 10-25 MB attachment limit of ordinary SMTP servers. */
const EXPORT_ZIP_MAX_BYTES = 20 * 1024 * 1024; // 20 MiB

/** Raw bytes of suppliers' files one export carries. Below the archive cap so originals alone can never
 *  fail the build, and large enough for one upload of the maximum size. */
const EXPORT_ZIP_MAX_ORIGINAL_BYTES = 10 * 1024 * 1024; // 10 MiB

/** Lists the originals that did not fit in the budget above. */
const OMITTED_ORIGINALS_FILENAME = 'omitted-originals.txt';

/** A slow or unreachable Chromium must not hang a sweep tick indefinitely. */
const EXPORT_ZIP_MAX_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export class ExportZipTooLargeError extends Error {
  constructor(
    readonly companyId: string,
    readonly maxBytes: number,
  ) {
    super(`Company ${companyId}'s data export exceeded ${maxBytes} bytes while building — aborted.`);
    this.name = 'ExportZipTooLargeError';
  }
}

export class ExportZipTimedOutError extends Error {
  constructor(
    readonly companyId: string,
    readonly maxDurationMs: number,
  ) {
    super(`Company ${companyId}'s data export took longer than ${maxDurationMs}ms — aborted.`);
    this.name = 'ExportZipTimedOutError';
  }
}

/** True when the export was refused for exceeding its size or time bound, not for a transient outage. */
export function isExportZipBoundError(
  error: unknown,
): error is ExportZipTooLargeError | ExportZipTimedOutError {
  return error instanceof ExportZipTooLargeError || error instanceof ExportZipTimedOutError;
}

/** `now` is a test seam only. */
export interface ExportZipLimits {
  maxBytes?: number;
  maxOriginalBytes?: number;
  maxDurationMs?: number;
  now?: () => number;
}

interface OriginalsBudget {
  remainingBytes: number;
  /** Set by the first file that does not fit: nothing is read after it. */
  spent: boolean;
  included: number;
  omitted: string[];
}

/** `fileName` is client-supplied: sanitised so it cannot escape its folder in the archive. */
function originalEntryName(fileName: unknown): string {
  const name = sanitizeFileName(typeof fileName === 'string' ? fileName : 'original');
  return name === '.' || name === '..' ? 'original' : name;
}

type ZipEntry = [name: string, content: Buffer];

/** The supplier's own file when it goes into the archive; the caller renders the document otherwise. */
async function receivedOriginal(
  companyId: string,
  documentId: string,
  data: Record<string, unknown> & { fileRef: string },
  budget: OriginalsBudget,
): Promise<ZipEntry | null> {
  const name = originalEntryName(data.fileName);
  if (!budget.spent) {
    const mime = typeof data.fileMime === 'string' ? data.fileMime : 'application/octet-stream';
    const original = await readInboundFile(companyId, data.fileRef, mime);
    if (!original) {
      logger.warn('Billing export: a received invoice has lost its original file', {
        category: 'billing',
        companyId,
        details: { companyId, documentId },
      });
      return null;
    }
    if (original.length <= budget.remainingBytes) {
      budget.remainingBytes -= original.length;
      budget.included += 1;
      return [`received-invoice/${documentId}/${name}`, original];
    }
    budget.spent = true;
  }
  budget.omitted.push(`${documentId}\t${name}`);
  return null;
}

async function forEachBounded<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await run(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Streams to a temp file instead of `generateAsync`, which would hold the whole archive in memory. */
async function streamZipToTempFile(
  zip: JSZip,
  companyId: string,
  maxBytes: number,
  maxDurationMs: number,
  now: () => number = Date.now,
): Promise<{ dir: string; path: string }> {
  const dir = await createTempWorkspace('invoicerr-billing-export');
  const path = join(dir, 'export.zip');
  const startedAt = now();
  let bytesWritten = 0;

  const guard = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytesWritten += chunk.length;
      if (bytesWritten > maxBytes) {
        callback(new ExportZipTooLargeError(companyId, maxBytes));
        return;
      }
      if (now() - startedAt > maxDurationMs) {
        callback(new ExportZipTimedOutError(companyId, maxDurationMs));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE' }),
      guard,
      createWriteStream(path),
    );
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => {
      // Best-effort cleanup; must never mask the error being thrown.
    });
    throw error;
  }

  return { dir, path };
}

@Injectable()
export class BillingExportService {
  constructor(private readonly documentsService: DocumentsService) {}

  /** A document that fails to render still gets its JSON. Size/time cap errors propagate, so callers
   *  walking many companies must catch per company. */
  async buildCompanyZip(companyId: string, limits: ExportZipLimits = {}): Promise<Buffer> {
    // Paged until exhausted: a data takeaway export cannot be capped.
    const documents = await listAllDocuments(companyId);
    const originals: OriginalsBudget = {
      remainingBytes: limits.maxOriginalBytes ?? EXPORT_ZIP_MAX_ORIGINAL_BYTES,
      spent: false,
      included: 0,
      omitted: [],
    };

    try {
      return await this.assembleZip(companyId, documents, originals, limits);
    } catch (error) {
      // Originals must never fail an export that fits without them: one more build, carrying none.
      if (!(error instanceof ExportZipTooLargeError) || originals.included === 0) throw error;
      const none: OriginalsBudget = { remainingBytes: 0, spent: true, included: 0, omitted: [] };
      return this.assembleZip(companyId, documents, none, limits);
    }
  }

  private async assembleZip(
    companyId: string,
    documents: Awaited<ReturnType<typeof listAllDocuments>>,
    originals: OriginalsBudget,
    limits: ExportZipLimits,
  ): Promise<Buffer> {
    const warn = (doc: (typeof documents)[number], error: unknown) =>
      logger.warn('Billing export: one document could not be rendered to PDF, JSON only', {
        category: 'billing',
        companyId,
        details: {
          companyId,
          documentId: doc.id,
          typeId: doc.typeId,
          error: error instanceof Error ? error.message : String(error),
        },
      });

    // Filled out of order, written in document order: the archive does not depend on render timings.
    const files: (ZipEntry | undefined)[] = [];
    const toRender: number[] = [];

    // One at a time: the originals' byte budget is spent in document order.
    for (const [index, doc] of documents.entries()) {
      try {
        const data = (doc.data ?? {}) as Record<string, unknown>;
        // The supplier's own file is the one to keep. A rendering stands in when it is gone or too big.
        if (doc.typeId === 'received-invoice' && typeof data.fileRef === 'string') {
          const original = await receivedOriginal(
            companyId,
            doc.id,
            { ...data, fileRef: data.fileRef },
            originals,
          );
          if (original) {
            files[index] = original;
            continue;
          }
        }
        toRender.push(index);
      } catch (error) {
        warn(doc, error);
      }
    }

    // As many as the render semaphore admits, so a large export never queues more than one round of
    // renders ahead of an interactive request.
    await forEachBounded(toRender, MAX_CONCURRENT_RENDERS, async (index) => {
      const doc = documents[index];
      try {
        if (doc.status === 'imported') {
          // An imported document's legal copy is its original file, which may not be a PDF and
          // which `renderInstancePdf` refuses to render.
          const original = await this.documentsService.downloadImportOriginal(companyId, doc.typeId, doc.id);
          files[index] = [`${doc.typeId}/${original.filename}`, Buffer.from(original.bytes)];
        } else {
          const pdf = await this.documentsService.renderInstancePdf(companyId, doc.typeId, doc.id);
          files[index] = [`${doc.typeId}/${doc.number ?? doc.id}.pdf`, pdf];
        }
      } catch (error) {
        warn(doc, error);
      }
    });

    const zip = new JSZip();
    for (const [index, doc] of documents.entries()) {
      zip.file(`${doc.typeId}/${doc.number ?? doc.id}.json`, JSON.stringify(doc, null, 2));
      const file = files[index];
      if (file) zip.file(file[0], file[1]);
    }

    if (originals.omitted.length > 0) {
      zip.file(
        OMITTED_ORIGINALS_FILENAME,
        [
          "These suppliers' original files are too large to fit and are NOT in this archive.",
          'Each line gives the received invoice id and the file name.',
          '',
          ...originals.omitted,
          '',
        ].join('\n'),
      );
    }

    const { dir: tempDir, path } = await streamZipToTempFile(
      zip,
      companyId,
      limits.maxBytes ?? EXPORT_ZIP_MAX_BYTES,
      limits.maxDurationMs ?? EXPORT_ZIP_MAX_DURATION_MS,
      limits.now,
    );
    try {
      return await readFile(path);
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {
        // Best-effort cleanup.
      });
    }
  }
}
