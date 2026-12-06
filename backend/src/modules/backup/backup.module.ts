import { Module } from '@nestjs/common';

import { BackupCoreModule } from './backup-core.module';
import { BackupController } from './backup.controller';
import { BackupStatusService } from './backup-status.service';

/**
 * HTTP half (`GET /api/backup/status`). Imported only when `isBackupEnabled()`; otherwise the module,
 * its queue and its route do not exist.
 */
@Module({
  imports: [BackupCoreModule],
  controllers: [BackupController],
  providers: [BackupStatusService],
  exports: [BackupCoreModule],
})
export class BackupModule {}
