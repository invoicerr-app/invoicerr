import { Module, OnApplicationBootstrap } from '@nestjs/common';

import { BackupCoreModule } from './backup-core.module';
import { BackupQueueDispatcher } from './queue/backup-queue.dispatcher';
import { BackupProcessor } from './queue/backup.processor';

/**
 * Consuming half of the backup queue, imported by the worker and, when `WORKER_INLINE` is not
 * `false`, by the API. Callers already gate it on `isBackupEnabled()`, so the repeatable is registered
 * unconditionally.
 */
@Module({
  imports: [BackupCoreModule],
  providers: [BackupProcessor],
})
export class BackupQueueWorkerModule implements OnApplicationBootstrap {
  constructor(private readonly dispatcher: BackupQueueDispatcher) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.dispatcher.registerBackupSweepRepeatable();
  }
}
