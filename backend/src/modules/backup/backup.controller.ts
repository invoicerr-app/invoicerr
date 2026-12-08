import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { InstanceOperatorGuard } from '@/guards/instance-operator.guard';

import { BackupStatusService, BackupStatusView } from './backup-status.service';

/**
 * Read-only: the sweep is a scheduled repeatable, never a user action. Instance operators only, since
 * run details name other tenants' object keys.
 */
@ApiTags('backup')
@Controller('backup')
@UseGuards(InstanceOperatorGuard)
export class BackupController {
  constructor(private readonly status: BackupStatusService) {}

  @Get('status')
  @ApiOperation({
    summary: 'Instance file-backup status',
    description:
      'Last completed/failed sweep of the periodic instance file backup (legal archives plus ' +
      'received-invoice/attachment/logo uploads) to the dedicated BACKUP_S3_* bucket, plus the ' +
      'configured schedule and when the next sweep is due.',
  })
  @ApiResponse({ status: 200, description: 'Backup status' })
  async getStatus(): Promise<BackupStatusView> {
    return this.status.getStatus();
  }
}
