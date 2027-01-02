import { Controller, Get, Req } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import type { RequestWithUser } from '@/types/request';

import { managesInstance } from './instance-owner';
import { type SecurityAlert, SecurityAlertService } from './security-alert.service';

@ApiTags('instance')
@Controller('instance/security-alert')
export class SecurityAlertController {
  constructor(private readonly securityAlertService: SecurityAlertService) {}

  @Get()
  @ApiOperation({
    summary: 'Security advisory covering the installed version',
    description:
      'Only whoever manages the instance gets an answer (see instance-owner.ts). Every other caller ' +
      'receives `{ "alert": null }`, the same body as an instance with no known advisory, so the ' +
      'response never reveals that the instance is vulnerable.',
  })
  @ApiResponse({ status: 200, description: 'The alert, or null' })
  async get(@Req() request: RequestWithUser): Promise<{ alert: SecurityAlert | null }> {
    // Checked first: an ineligible caller never triggers the outbound call.
    if (!(await managesInstance(request))) return { alert: null };
    return { alert: await this.securityAlertService.getAlert() };
  }
}
