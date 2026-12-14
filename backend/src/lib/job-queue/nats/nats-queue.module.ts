import { getQueueToken } from '@nestjs/bullmq';
import { DynamicModule, Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';

import { readNatsSettings } from '../queue-backend';
import { NatsJobBroker } from './nats-broker';
import { NatsWorkerExplorer } from './nats-worker-explorer';

/** One NATS connection and one worker explorer per process, however many modules register queues. */
@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [
    { provide: NatsJobBroker, useFactory: () => NatsJobBroker.connect(readNatsSettings()) },
    NatsWorkerExplorer,
  ],
  exports: [NatsJobBroker],
})
export class NatsJobQueueCoreModule {}

/** Provides each named queue under the same token `@InjectQueue()` resolves with BullMQ. */
@Module({})
export class NatsJobQueueModule {
  static registerQueue(...names: string[]): DynamicModule {
    const providers = names.map((name) => ({
      provide: getQueueToken(name),
      useFactory: (broker: NatsJobBroker) => broker.queue(name),
      inject: [NatsJobBroker],
    }));
    return {
      module: NatsJobQueueModule,
      imports: [NatsJobQueueCoreModule],
      providers,
      exports: providers,
    };
  }
}
