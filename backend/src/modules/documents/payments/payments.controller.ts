import { RequiresScope } from '@/utils/scope-check';
import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';

import { ActiveCompany } from '@/decorators/active-company.decorator';

import { PaymentSessionsService } from './payment-sessions.service';

/**
 * Online payment ("paiement en ligne") — the STAFF-facing half. Company-authenticated
 * (`@ActiveCompany()`, the global `AuthGuard`/`RolesGuard` apply as usual — no `@Public()` here),
 * unlike `PaymentsWebhookController` right next to it. A bespoke top-level path (`/payments/...`),
 * never folded into `documents.controller.ts`'s own generic `:id/...` routes — the same
 * "no generic-document counterpart at all" reasoning `BankReconciliationController`'s own header
 * already gives for its bespoke routes: a checkout session is not a `DocumentInstance`, and this read
 * has no notion of `typeId` (only "invoice" ever grows one).
 *
 * No product screen renders the sessions list: see
 * `PaymentSessionsService.listSessionsForDocument`'s own header on why it exists anyway.
 */
@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentSessions: PaymentSessionsService) {}

  @Get('active-provider')
  @RequiresScope('company:read')
  @ApiOperation({
    summary: 'The payment provider in use',
    description:
      "The provider the client portal's Pay button goes through, or null when none can be used " +
      '(nothing connected, the chosen one disconnected, or a choice still to be made).',
  })
  @ApiResponse({ status: 200, description: 'Provider resolved' })
  async getActiveProvider(@ActiveCompany() companyId: string) {
    return { providerId: await this.paymentSessions.resolveProviderInUse(companyId) };
  }

  @Get(':documentId/sessions')
  @RequiresScope('invoices:read')
  @ApiOperation({
    summary: "One invoice's own checkout sessions",
    description:
      'Every session ever opened for this invoice, most recently opened first — status only, never a ' +
      "provider credential. Company-scoped: another company's documentId resolves to an empty list.",
  })
  @ApiParam({ name: 'documentId', type: String })
  @ApiResponse({ status: 200, description: 'Sessions retrieved' })
  listSessions(@ActiveCompany() companyId: string, @Param('documentId') documentId: string) {
    return this.paymentSessions.listSessionsForDocument(companyId, documentId);
  }
}
