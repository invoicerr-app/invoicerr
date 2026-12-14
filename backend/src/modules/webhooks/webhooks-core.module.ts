/**
 * Providers-only half of outbound webhooks, split so a `ROLE=worker` process can consume the queue
 * too. `BullModule` is exported so the consumer resolves the same named connection. The processor
 * itself belongs to the consuming half.
 */
import { Module } from '@nestjs/common';

import { JobQueueModule } from '@/lib/job-queue/job-queue.module';

import { Q_WEBHOOK_DELIVERY, WEBHOOK_BULL_CONFIG_KEY } from './queue/webhook-queue.constants';
import { WebhookDeliveryService } from './webhook-delivery.service';
import { WebhookDispatcherService } from './webhook-dispatcher.service';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [
    JobQueueModule.forRoot(WEBHOOK_BULL_CONFIG_KEY),
    JobQueueModule.registerQueue({ configKey: WEBHOOK_BULL_CONFIG_KEY, name: Q_WEBHOOK_DELIVERY }),
  ],
  providers: [WebhooksService, WebhookDispatcherService, WebhookDeliveryService],
  exports: [JobQueueModule.exported(), WebhooksService, WebhookDispatcherService, WebhookDeliveryService],
})
export class WebhooksCoreModule {}
