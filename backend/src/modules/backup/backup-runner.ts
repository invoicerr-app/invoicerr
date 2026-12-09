/**
 * Periodic, encrypted, secondary copy of every document file (legal archives and
 * `DOCUMENTS_INBOUND_DIR`) to an operator-controlled bucket. Disaster recovery only: the app never
 * reads it back. No database dump here; Postgres has its own backup story.
 *
 * Every source key is content-addressed, so an existing key of the expected size means "already
 * backed up". One failed file is recorded and the sweep moves on; the run is `FAILED` only when it
 * cannot start (missing encryption key, or source enumeration throwing).
 */
import { Injectable } from '@nestjs/common';

import { BACKUP_ENCRYPTION_OVERHEAD_BYTES, isBackupEncryptionAvailable } from './backup-crypto';
import { BackupDestination } from './backup-destination';
import {
  BackupRunError,
  FinishBackupRunInput,
  finishBackupRun,
  startBackupRun,
} from './backup-runs.persistence';
import { listArchiveBackupSources } from './sources/archive-source';
import { BackupSourceFile } from './sources/backup-source';
import { listInboundBackupSources } from './sources/inbound-source';

/** What `finishBackupRun` persists, plus the run's id: the result is handed to it as is. */
export interface RunBackupSweepResult extends FinishBackupRunInput {
  runId: string;
}

@Injectable()
export class BackupRunner {
  constructor(private readonly destination: BackupDestination) {}

  async runSweep(): Promise<RunBackupSweepResult> {
    const runId = await startBackupRun();

    if (!isBackupEncryptionAvailable()) {
      // Checked once up front: a per-file failure would repeat the same error for every file.
      return this.fail(
        runId,
        new Error('BACKUP_ENCRYPTION_KEY is missing or invalid — refusing to upload backups in the clear.'),
        '(backup encryption key)',
      );
    }

    let sources: BackupSourceFile[];
    try {
      sources = [...(await listArchiveBackupSources()), ...(await listInboundBackupSources())];
    } catch (error) {
      return this.fail(runId, error);
    }

    let filesUploaded = 0;
    let filesSkipped = 0;
    let bytesUploaded = 0n;
    const errors: BackupRunError[] = [];

    for (const file of sources) {
      try {
        const existingSize = await this.destination.existingSize(file.key);
        // The destination holds the encrypted artifact, larger than the plaintext by a fixed overhead.
        if (existingSize === file.size + BACKUP_ENCRYPTION_OVERHEAD_BYTES) {
          filesSkipped += 1;
          continue;
        }
        const stream = await file.read();
        await this.destination.upload(file.key, stream);
        filesUploaded += 1;
        bytesUploaded += BigInt(file.size);
      } catch (error) {
        errors.push({ key: file.key, message: describeError(error) });
      }
    }

    const result: RunBackupSweepResult = {
      runId,
      status: 'COMPLETED',
      filesScanned: sources.length,
      filesUploaded,
      filesSkipped,
      filesFailed: errors.length,
      bytesUploaded,
      errors,
    };
    await finishBackupRun(runId, result);
    return result;
  }

  private async fail(
    runId: string,
    error: unknown,
    key = '(enumerating backup sources)',
  ): Promise<RunBackupSweepResult> {
    const result: RunBackupSweepResult = {
      runId,
      status: 'FAILED',
      filesScanned: 0,
      filesUploaded: 0,
      filesSkipped: 0,
      filesFailed: 1,
      bytesUploaded: 0n,
      errors: [{ key, message: describeError(error) }],
    };
    await finishBackupRun(runId, result);
    return result;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
