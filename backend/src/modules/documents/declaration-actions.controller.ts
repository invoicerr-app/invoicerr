import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { ActiveCompany } from '@/decorators/active-company.decorator';
import { Roles } from '@/decorators/roles.decorator';
import { User } from '@/decorators/user.decorator';
import { CurrentUser } from '@/types/user';
import { RequiresDocumentTypeScope } from '@/utils/scope-check';

import { CompanyRole } from '../../../prisma/generated/prisma/client';
import { DeclarationActionsService } from './reporting/declaration-actions.service';

function actorOf(user: CurrentUser) {
  return { id: user.id, name: `${user.firstname} ${user.lastname}`.trim() || user.email };
}

@ApiTags('documents')
@Controller('documents/declarations')
export class DeclarationActionsController {
  constructor(private readonly declarationActions: DeclarationActionsService) {}

  @Post(':eventId/retry')
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresDocumentTypeScope('write', 'every-type')
  @ApiOperation({
    summary: 'Send a blocked or failed declaration again',
    description: 'Journals who asked, then queues the declaration. Refused for a cancelled payment.',
  })
  @ApiBody({
    required: false,
    schema: { type: 'object', properties: { alreadyDeclared: { type: 'boolean' } } },
  })
  @ApiResponse({ status: 201, description: 'The status now journaled' })
  @ApiResponse({ status: 400, description: 'Cancelled payment, or an imported invoice with no answer' })
  @ApiResponse({ status: 409, description: 'Already settled, superseded or still being processed' })
  retry(
    @ActiveCompany() companyId: string,
    @Param('eventId') eventId: string,
    @User() user: CurrentUser,
    @Body() body?: { alreadyDeclared?: boolean },
  ) {
    return this.declarationActions.retry(companyId, eventId, actorOf(user), body?.alreadyDeclared);
  }

  @Post(':eventId/mark-done')
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresDocumentTypeScope('write', 'every-type')
  @ApiOperation({
    summary: 'Mark a blocked or failed declaration as done on the platform',
    description: 'Nothing is sent. The journal records who stated it.',
  })
  @ApiResponse({ status: 201, description: 'The status now journaled' })
  @ApiResponse({ status: 409, description: 'Already settled, superseded or still being processed' })
  markDone(
    @ActiveCompany() companyId: string,
    @Param('eventId') eventId: string,
    @User() user: CurrentUser,
  ) {
    return this.declarationActions.markDone(companyId, eventId, actorOf(user));
  }
}
