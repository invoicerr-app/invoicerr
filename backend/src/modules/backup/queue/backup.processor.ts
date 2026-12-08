import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import { BackupRunner } from '../backup-runner';
import { BackupSweepJobResult, toBackupSweepJobResult } from './backup-job-result';
import { Q_BACKUP } from './backup-queue.constants';

/**
 * No try/catch: a thrown error must reach BullMQ as a failed attempt. Per-file failures are already
 * recorded in the run and never thrown. The result is converted because it carries a `bigint`.
 */
@Processor(Q_BACKUP)
export class BackupProcessor extends WorkerHost {
  private readonly logger = new Logger(BackupProcessor.name);

  constructor(private readonly runner: BackupRunner) {
    super();
  }

  async process(job: Job): Promise<BackupSweepJobResult> {
    this.logger.log(`Running the instance-backup sweep (job ${job.id})`);
    const result = await this.runner.runSweep();
    this.logger.log(
      `Instance-backup sweep ${result.runId} (${result.status}): ${result.filesUploaded} uploaded, ` +
        `${result.filesSkipped} skipped, ${result.filesFailed} failed, ${result.bytesUploaded} bytes.`,
    );
    return toBackupSweepJobResult(result);
  }
}
