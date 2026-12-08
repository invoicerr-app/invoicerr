import { Module } from '@nestjs/common';

import { BackupDestination } from './backup-destination';
import { BackupRunner } from './backup-runner';
import { BackupQueueDispatcher } from './queue/backup-queue.dispatcher';
import { BackupQueueModule } from './queue/backup-queue.module';

/** Providers only, so a worker gets the same `BackupRunner` wiring without the controller. */
@Module({
  imports: [BackupQueueModule],
  providers: [BackupDestination, BackupRunner, BackupQueueDispatcher],
  exports: [BackupQueueModule, BackupRunner, BackupQueueDispatcher],
})
export class BackupCoreModule {}
