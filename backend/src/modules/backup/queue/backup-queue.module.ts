import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { redisConnection } from '@/lib/redis-connection';

import { Q_BACKUP } from './backup-queue.constants';

/**
 * Connection passed inline rather than through a second `BullModule.forRoot()`, so this module does
 * not depend on the documents queue module being imported first.
 */
@Module({
  imports: [BullModule.registerQueue({ name: Q_BACKUP, connection: redisConnection() })],
  exports: [BullModule],
})
export class BackupQueueModule {}
