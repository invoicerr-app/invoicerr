import { BullModule, RegisterQueueOptions } from '@nestjs/bullmq';
import { DynamicModule, Type } from '@nestjs/common';

import { bullmqQueueOptions } from '@/lib/redis-connection';
import { NatsJobQueueCoreModule, NatsJobQueueModule } from './nats/nats-queue.module';
import { readJobQueueBackend } from './queue-backend';

/**
 * The one place a module registers its queues. With `JOB_QUEUE_BACKEND=bullmq` (the default) these
 * return exactly the `BullModule` registrations the modules used to write themselves; with `nats`
 * they return the NATS JetStream equivalents under the same injection tokens, so dispatchers,
 * `@InjectQueue()` and `@Processor()` classes are untouched.
 */
export const JobQueueModule = {
  /** `BullModule.forRoot(configKey, bullmqQueueOptions())`, or the shared NATS connection. */
  forRoot(configKey?: string): DynamicModule | Type<unknown> {
    if (readJobQueueBackend() === 'nats') return NatsJobQueueCoreModule;
    return configKey
      ? BullModule.forRoot(configKey, bullmqQueueOptions())
      : BullModule.forRoot(bullmqQueueOptions());
  },

  /** `BullModule.registerQueue(...)`, or the NATS queues of the same names. */
  registerQueue(...options: RegisterQueueOptions[]): DynamicModule {
    if (readJobQueueBackend() === 'nats') {
      return NatsJobQueueModule.registerQueue(...options.map((option) => option.name ?? 'default'));
    }
    return BullModule.registerQueue(...options);
  },

  /** What a module lists in `exports` so its importers resolve the queues it registered. */
  exported(): Type<unknown> {
    return readJobQueueBackend() === 'nats' ? NatsJobQueueModule : BullModule;
  },
};
