import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';

import { readBackupScheduleCron } from './backup.constants';
import { BackupRunSummary, getLatestBackupRun } from './backup-runs.persistence';
import { BACKUP_SWEEP_JOB_NAME, Q_BACKUP } from './queue/backup-queue.constants';

/**
 * The route is open to any company's OWNER, and `errors` carry other tenants' object keys and raw
 * fs/S3 messages, so they never leave the database; `filesFailed` is the public signal.
 */
export type PublicBackupRunSummary = Omit<BackupRunSummary, 'errors'>;

function toPublicBackupRunSummary(run: BackupRunSummary): PublicBackupRunSummary {
  const { errors: _errors, ...rest } = run;
  return rest;
}

export interface BackupStatusView {
  /** `BACKUP_S3_SCHEDULE`, default daily 03:00 UTC. */
  schedule: string;
  lastRun: PublicBackupRunSummary | null;
  /** ISO-8601, `null` until the repeatable is registered at bootstrap. */
  nextRunAt: string | null;
}

/**
 * `nextRunAt` comes from BullMQ's scheduler, never a second cron parser. Matched by job name because
 * BullMQ derives the scheduler id from a hash of the repeat options, not from our `jobId`.
 */
@Injectable()
export class BackupStatusService {
  constructor(@InjectQueue(Q_BACKUP) private readonly queue: Queue) {}

  async getStatus(): Promise<BackupStatusView> {
    const [lastRun, schedulers] = await Promise.all([getLatestBackupRun(), this.queue.getJobSchedulers()]);
    const scheduler = schedulers.find((entry) => entry.name === BACKUP_SWEEP_JOB_NAME);
    return {
      schedule: readBackupScheduleCron(),
      lastRun: lastRun ? toPublicBackupRunSummary(lastRun) : null,
      nextRunAt: scheduler?.next ? new Date(scheduler.next).toISOString() : null,
    };
  }
}
