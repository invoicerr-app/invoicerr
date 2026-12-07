/** The only file of the module that touches `prisma`, so the runner can be tested with it mocked. */
import prisma from '@/prisma/prisma.service';

import { BackupRunStatus } from '../../../prisma/generated/prisma/client';

export interface BackupRunError {
  key: string;
  message: string;
}

/** Created before touching any source, so the status route can show a run in flight. */
export async function startBackupRun(): Promise<string> {
  const run = await prisma.backupRun.create({ data: {} });
  return run.id;
}

export interface FinishBackupRunInput {
  status: BackupRunStatus;
  filesScanned: number;
  filesUploaded: number;
  filesSkipped: number;
  filesFailed: number;
  bytesUploaded: bigint;
  errors: BackupRunError[];
}

export async function finishBackupRun(id: string, input: FinishBackupRunInput): Promise<void> {
  await prisma.backupRun.update({
    where: { id },
    data: {
      status: input.status,
      filesScanned: input.filesScanned,
      filesUploaded: input.filesUploaded,
      filesSkipped: input.filesSkipped,
      filesFailed: input.filesFailed,
      bytesUploaded: input.bytesUploaded,
      errors: input.errors as unknown as object,
      finishedAt: new Date(),
    },
  });
}

export interface BackupRunSummary {
  id: string;
  status: BackupRunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  filesScanned: number;
  filesUploaded: number;
  filesSkipped: number;
  filesFailed: number;
  /** Stringified: a `BigInt` does not survive `JSON.stringify`. */
  bytesUploaded: string;
  errors: BackupRunError[];
}

/** `null` when no sweep has run yet. */
export async function getLatestBackupRun(): Promise<BackupRunSummary | null> {
  const run = await prisma.backupRun.findFirst({ orderBy: { startedAt: 'desc' } });
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    filesScanned: run.filesScanned,
    filesUploaded: run.filesUploaded,
    filesSkipped: run.filesSkipped,
    filesFailed: run.filesFailed,
    bytesUploaded: run.bytesUploaded.toString(),
    errors: (run.errors as unknown as BackupRunError[] | null) ?? [],
  };
}
