/**
 * Providers-only half of the ownership-transfer queue, split so a `ROLE=worker` process can consume
 * it too; `transfer.module.ts` is the HTTP half. This module holds only the BullMQ connection it
 * registers under `TRANSFER_BULL_CONFIG_KEY` and `TransferExpirySweepRunner`; no `@Processor()` here.
 * Does NOT provide `TransferExpiryProcessor` or register the repeatable — that is the CONSUMING half's
 * own job (`transfer-queue-worker.module.ts`), exactly mirroring `billing-core.module.ts` versus
 * `billing-queue-worker.module.ts`. `exports: [JobQueueModule.exported()]` is what lets that OTHER module's own
 * `@InjectQueue(Q_COMPANY_TRANSFER)`/`@Processor()` resolve a connection registered under
 * `TRANSFER_BULL_CONFIG_KEY` without redefining it — see `queue/transfer-queue.constants.ts`'s own
 * header for why an unnamed `forRoot()` here would be a bug.
 */
import { Module } from '@nestjs/common';

import { JobQueueModule } from '@/lib/job-queue/job-queue.module';

import { MailService } from '@/mail/mail.service';

import { TransferExpirySweepRunner } from './transfer-expiry-sweep-runner';
import { Q_COMPANY_TRANSFER, TRANSFER_BULL_CONFIG_KEY } from './queue/transfer-queue.constants';

@Module({
  imports: [
    JobQueueModule.forRoot(TRANSFER_BULL_CONFIG_KEY),
    JobQueueModule.registerQueue({ configKey: TRANSFER_BULL_CONFIG_KEY, name: Q_COMPANY_TRANSFER }),
  ],
  providers: [MailService, TransferExpirySweepRunner],
  exports: [JobQueueModule.exported(), TransferExpirySweepRunner],
})
export class TransferCoreModule {}
