import { Module } from '@nestjs/common';

import { JobQueueModule } from '@/lib/job-queue/job-queue.module';

import { bullmqQueueOptions } from '@/lib/redis-connection';

import { Q_BACKUP } from './backup-queue.constants';

/**
 * Connection passed inline rather than through a second `BullModule.forRoot()`, so this module does
 * not depend on the documents queue module being imported first.
 */
@Module({
  imports: [JobQueueModule.registerQueue({ name: Q_BACKUP, ...bullmqQueueOptions() })],
  exports: [JobQueueModule.exported()],
})
export class BackupQueueModule {}
