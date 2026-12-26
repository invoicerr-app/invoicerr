import { Controller, Post, Param, Body, Get, Delete, Patch } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { WebhooksService } from './webhooks.service';
import {
  Company,
  CompanyRole,
  Webhook,
  WebhookEvent,
  WebhookType,
} from '../../../prisma/generated/prisma/client';
import { WebhookDispatcherService } from './webhook-dispatcher.service';
import { dispatchWebhookSafely } from './dispatch-webhook-safely';
import { ActiveCompany } from '@/decorators/active-company.decorator';
import { Roles } from '@/decorators/roles.decorator';
import { RequiresScope } from '@/utils/scope-check';

/**
 * Other webhooks subscribed to the WEBHOOK_* events receive this payload, never the secret, which
 * belongs to the caller of the request alone. A failed dispatch is logged (in the app's own logs, like
 * every other webhook call site) and never fails the request.
 */
function lifecyclePayload(webhook: Webhook, company: Company) {
  return { webhook: { ...webhook, secret: undefined }, company };
}

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly webhooksService: WebhooksService,
    private readonly webhookDispatcher: WebhookDispatcherService,
  ) {}

  @Get('options')
  @RequiresScope('webhooks:read')
  @ApiOperation({
    summary: 'List webhook types and events',
    description: 'Returns the available webhook types and event types for configuring a webhook.',
  })
  @ApiResponse({ status: 200, description: 'Webhook types and events retrieved' })
  async options() {
    const types = Object.values(WebhookType);
    const events = Object.values(WebhookEvent);

    return { types, events };
  }

  @Get(':id')
  @RequiresScope('webhooks:read')
  @ApiOperation({
    summary: 'Get a webhook by ID',
    description: 'Returns a single webhook configuration (without the secret).',
  })
  @ApiParam({ name: 'id', type: String, description: 'Webhook ID' })
  @ApiResponse({ status: 200, description: 'Webhook retrieved' })
  @ApiResponse({ status: 404, description: 'Webhook not found' })
  async findOne(@ActiveCompany() companyId: string, @Param('id') id: string) {
    return this.webhooksService.findOne(companyId, id);
  }

  // Protected CRUD endpoints for managing webhooks (company-scoped)
  @Get()
  @RequiresScope('webhooks:read')
  @ApiOperation({
    summary: 'List all webhooks',
    description: 'Returns all webhook configurations for the current company (secrets are excluded).',
  })
  @ApiResponse({ status: 200, description: 'Webhooks retrieved' })
  async list(@ActiveCompany() companyId: string) {
    return this.webhooksService.list(companyId);
  }

  @Post()
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresScope('webhooks:write')
  @ApiOperation({
    summary: 'Create a webhook',
    description: 'Creates a new webhook configuration. The secret is returned only in this response.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        type: { type: 'string', description: 'Webhook type, e.g. GENERIC' },
        events: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'List of event types to subscribe to, at least one',
        },
        secret: { type: 'string', description: 'Optional pre-set secret; generated if omitted' },
      },
      required: ['url', 'events'],
    },
  })
  @ApiResponse({ status: 201, description: 'Webhook created' })
  async create(@ActiveCompany() companyId: string, @Body() body: any) {
    const { webhook, company } = await this.webhooksService.create(companyId, body);
    await dispatchWebhookSafely(
      this.webhookDispatcher,
      WebhookEvent.WEBHOOK_CREATED,
      lifecyclePayload(webhook, company),
      { message: 'Failed to dispatch WEBHOOK_CREATED webhook', category: 'webhook-dispatcher' },
    );

    return { success: true, data: { ...webhook } };
  }

  @Patch(':id')
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresScope('webhooks:write')
  @ApiOperation({
    summary: 'Update a webhook',
    description: 'Updates the URL, type, events, or secret of an existing webhook configuration.',
  })
  @ApiParam({ name: 'id', type: String, description: 'Webhook ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        type: { type: 'string' },
        events: { type: 'array', items: { type: 'string' }, minItems: 1 },
        secret: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Webhook updated' })
  @ApiResponse({ status: 404, description: 'Webhook not found' })
  async update(@ActiveCompany() companyId: string, @Param('id') id: string, @Body() body: any) {
    const { webhook, company } = await this.webhooksService.update(companyId, id, body);
    await dispatchWebhookSafely(
      this.webhookDispatcher,
      WebhookEvent.WEBHOOK_UPDATED,
      lifecyclePayload(webhook, company),
      { message: 'Failed to dispatch WEBHOOK_UPDATED webhook', category: 'webhook-dispatcher' },
    );

    return { success: true, data: { ...webhook, secret: undefined } };
  }

  @Delete(':id')
  @Roles(CompanyRole.OWNER, CompanyRole.ADMIN)
  @RequiresScope('webhooks:write')
  @ApiOperation({ summary: 'Delete a webhook', description: 'Permanently removes a webhook configuration.' })
  @ApiParam({ name: 'id', type: String, description: 'Webhook ID' })
  @ApiResponse({ status: 200, description: 'Webhook deleted' })
  @ApiResponse({ status: 404, description: 'Webhook not found' })
  async remove(@ActiveCompany() companyId: string, @Param('id') id: string) {
    const { webhook, company } = await this.webhooksService.remove(companyId, id);
    await dispatchWebhookSafely(
      this.webhookDispatcher,
      WebhookEvent.WEBHOOK_DELETED,
      lifecyclePayload(webhook, company),
      { message: 'Failed to dispatch WEBHOOK_DELETED webhook', category: 'webhook-dispatcher' },
    );

    return { success: true };
  }
}
