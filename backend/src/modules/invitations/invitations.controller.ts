import { RequiresScope } from '@/utils/scope-check';
import { Controller, Get, Post, Delete, Body, Param, Query, BadRequestException } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { STRICT_ANON_THROTTLE } from '@/lib/throttle-presets';
import { InvitationsService } from './invitations.service';
import { CanRegisterResponseDto } from './dto/can-register.dto';
import { ActiveCompany } from '@/decorators/active-company.decorator';
import { CompanyRole } from '../../../prisma/generated/prisma/client';
import { Roles } from '@/decorators/roles.decorator';
import { DemoRestricted } from '@/decorators/demo-restricted.decorator';
import { User } from '@/decorators/user.decorator';
import { CurrentUser } from '@/types/user';
import { Public } from '@thallesp/nestjs-better-auth';
import { createPendingSignupStore, createRedisClientForPendingSignups } from '@/lib/pending-signup-store';
import { hashInvitationCode } from '@/lib/invitation-code';

// A second, independent connection to the same Redis-backed store `lib/auth.ts` writes through — not
// a shared singleton, deliberately: this controller runs inside Nest DI (unlike `lib/auth.ts`, which
// runs outside it entirely — see that file's own header), and the two never need to share a live
// client object to agree on the same DATA, only on the same key names (`pending-signup-store.ts`'s
// own `invitationCodeKey`), which they do by construction. Mirrors how `lib/redis-connection.ts#
// createLibRedisClient` is already called independently by more than one consumer in this codebase
// rather than threaded through as a single shared instance.
const pendingSignupStore = createPendingSignupStore(createRedisClientForPendingSignups());

@ApiTags('invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly invitationsService: InvitationsService) {}

  @Get('can-register')
  @Public()
  @ApiOperation({
    summary: 'Check if registration is allowed',
    description: 'Checks whether a given invitation code is valid and allows registration (public).',
  })
  @ApiQuery({ name: 'code', required: false, type: String, description: 'Invitation code to validate' })
  @ApiResponse({ status: 200, description: 'Registration status retrieved', type: CanRegisterResponseDto })
  async canRegister(@Query('code') code?: unknown) {
    // A query key repeated in the URL (`?code=a&code=b`) arrives as an array, exactly like a
    // repeated body field: only a string ever names an invitation, so anything else is "no code".
    return this.invitationsService.canRegister(typeof code === 'string' ? code : undefined);
  }

  @Get('is-first-user')
  @Public()
  // An anonymous scan of this route finds every freshly-deployed, not-yet-claimed self-hosted
  // instance on the internet for free (the next signup on one automatically becomes its admin) — the
  // same class of "reconnaissance oracle" `sso-lookup.controller.ts`'s own rate limit exists for, so
  // this borrows its exact numbers: mass-probing many instances still costs something per attempt,
  // even though the underlying fact (nobody has registered yet) is inherent to the "first user claims
  // the instance" model and not something this route itself introduces (the identical answer is one
  // signup attempt away regardless).
  @Throttle({ default: STRICT_ANON_THROTTLE })
  @ApiOperation({
    summary: 'Check if this is the first user',
    description: 'Returns whether any user has been registered yet (public).',
  })
  @ApiResponse({ status: 200, description: 'First user status retrieved' })
  async isFirstUser() {
    const isFirst = await this.invitationsService.isFirstUser();
    return { isFirstUser: isFirst };
  }

  @Post('validate')
  @Public()
  @ApiOperation({
    summary: 'Validate an invitation code',
    description:
      'Validates an invitation code and email pair, storing the code for the registration flow (public).',
  })
  @ApiResponse({ status: 201, description: 'Invitation code validated' })
  async validateInvitation(@Body() body: { code?: unknown; email?: unknown }) {
    // A JSON body is attacker-shaped: a repeated field arrives as an array, and the code is then fed
    // to a digest. Reading only a string keeps the digest's input a string by construction.
    const code = typeof body.code === 'string' ? body.code : '';
    const email = typeof body.email === 'string' ? body.email : '';
    if (!code || !email) {
      throw new BadRequestException('Code and email are required');
    }

    const result = await this.invitationsService.canRegister(code);

    if (!result.allowed) {
      throw new BadRequestException(result.message || 'Invalid invitation code');
    }

    // The digest, never the code: the Redis entry only has to survive until the signup hook reads it
    // back, and a Redis dump must not be any more replayable than a Postgres one.
    await pendingSignupStore.setPendingInvitationCode(email.toLowerCase(), hashInvitationCode(code));

    return { valid: true, message: 'Invitation code validated' };
  }

  @Post()
  // A demo instance closes sign-up, so a code created there could never be used.
  @DemoRestricted()
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresScope('company:write')
  @ApiOperation({
    summary: 'Create an invitation',
    description:
      'Generates a new invitation link/code for inviting a user to the active company with a given role.',
  })
  @ApiResponse({ status: 201, description: 'Invitation created' })
  async createInvitation(
    @User() user: CurrentUser,
    @ActiveCompany() companyId: string,
    @Body() body: { expiresInDays?: number; role?: CompanyRole },
  ) {
    return this.invitationsService.createInvitation(
      user.id,
      companyId,
      body.role || CompanyRole.MEMBER,
      body.expiresInDays,
    );
  }

  @Get()
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresScope('company:read')
  @ApiOperation({
    summary: 'List invitations',
    description: 'Returns all pending invitations for the active company.',
  })
  @ApiResponse({ status: 200, description: 'Invitations retrieved' })
  async listInvitations(@ActiveCompany() companyId: string) {
    return this.invitationsService.listInvitations(companyId);
  }

  @Delete(':id')
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresScope('company:write')
  @ApiOperation({ summary: 'Delete an invitation', description: 'Revokes a pending invitation by its ID.' })
  @ApiParam({ name: 'id', type: String, description: 'Invitation ID' })
  @ApiResponse({ status: 200, description: 'Invitation deleted' })
  async deleteInvitation(@Param('id') id: string, @ActiveCompany() companyId: string) {
    return this.invitationsService.deleteInvitation(id, companyId);
  }
}
