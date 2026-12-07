import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';

import { registerRepeatableSweeps } from '@/lib/queue-repeatables';

import { readBackupScheduleCron } from '../backup.constants';
import { BACKUP_SWEEP_JOB_ID, BACKUP_SWEEP_JOB_NAME, Q_BACKUP } from './backup-queue.constants';

/**
 * Registers the backup-sweep repeatable; idempotent across the cluster. A cron `pattern` (not
 * `every`) keeps it on a fixed hour. Editing the schedule creates a new repeatable key, so
 * `registerRepeatableSweeps` also retires the superseded one.
 */
@Injectable()
export class BackupQueueDispatcher {
  private readonly logger = new Logger(BackupQueueDispatcher.name);

  constructor(@InjectQueue(Q_BACKUP) private readonly queue: Queue) {}

  async registerBackupSweepRepeatable(): Promise<void> {
    const pattern = readBackupScheduleCron();
    await registerRepeatableSweeps(this.queue, [
      { name: BACKUP_SWEEP_JOB_NAME, jobId: BACKUP_SWEEP_JOB_ID, repeat: { pattern, tz: 'UTC' } },
    ]);
    this.logger.log(`Registered the instance-backup sweep repeatable (cron "${pattern}", UTC).`);
  }
}
