import { getQueueToken } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, ModuleRef } from '@nestjs/core';

import { NatsJob } from './nats-job';
import { NatsQueue } from './nats-queue';
import { NatsWorker, NatsWorkerEvent } from './nats-worker';
import { NatsJobBroker } from './nats-broker';

/** Metadata keys `@nestjs/bullmq`'s `@Processor()` and `@OnWorkerEvent()` write; pinned by a spec. */
export const PROCESSOR_METADATA = 'bullmq:processor_metadata';
export const WORKER_METADATA = 'bullmq:worker_metadata';
export const ON_WORKER_EVENT_METADATA = 'bullmq:worker_events_metadata';

type ProcessorOptions = { name?: string };
type WorkerOptions = { concurrency?: number };
type WorkerEventOptions = { eventName?: string };

interface ProcessorHost {
  process(job: NatsJob): Promise<unknown>;
  _worker?: unknown;
  [method: string]: unknown;
}

/**
 * The NATS counterpart of `@nestjs/bullmq`'s explorer: finds every `@Processor()` provider of the
 * process (only worker modules provide them, as with BullMQ) and runs it on its queue with the
 * `concurrency` given to the decorator, wiring its `@OnWorkerEvent()` handlers. Consumption starts at
 * bootstrap, once every `onModuleInit` hook has run, as `@nestjs/bullmq` starts its workers.
 */
@Injectable()
export class NatsWorkerExplorer implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('NatsWorkerExplorer');
  private readonly workers: NatsWorker[] = [];

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly moduleRef: ModuleRef,
    private readonly broker: NatsJobBroker,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    for (const wrapper of this.discovery.getProviders()) {
      if (wrapper.isAlias || !wrapper.instance) continue;
      const instance = wrapper.instance as ProcessorHost;
      const metatype = instance.constructor;
      const processor: ProcessorOptions | undefined = Reflect.getMetadata(PROCESSOR_METADATA, metatype);
      if (!processor) continue;
      const queueName = processor.name || 'default';
      const queue = this.resolveQueue(queueName);
      const workerOptions: WorkerOptions = Reflect.getMetadata(WORKER_METADATA, metatype) ?? {};
      const listeners = this.eventListeners(instance);
      const worker = new NatsWorker(
        this.broker,
        queue,
        (job) => instance.process(job),
        workerOptions.concurrency ?? 1,
        (event, ...args) => this.dispatch(listeners.get(event), args),
      );
      instance._worker = worker;
      await worker.start();
      this.workers.push(worker);
      const concurrency = workerOptions.concurrency ?? 1;
      this.logger.log(`Consuming queue "${queueName}" on NATS (concurrency ${concurrency}).`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map((worker) => worker.close()));
  }

  private resolveQueue(name: string): NatsQueue {
    try {
      return this.moduleRef.get<NatsQueue>(getQueueToken(name), { strict: false });
    } catch {
      return this.broker.queue(name);
    }
  }

  private eventListeners(instance: ProcessorHost): Map<NatsWorkerEvent, ((...args: unknown[]) => unknown)[]> {
    const listeners = new Map<NatsWorkerEvent, ((...args: unknown[]) => unknown)[]>();
    const prototype = Object.getPrototypeOf(instance);
    for (const method of this.scanner.getAllMethodNames(prototype)) {
      const handler = instance[method];
      if (typeof handler !== 'function') continue;
      const metadata: WorkerEventOptions | undefined = Reflect.getMetadata(ON_WORKER_EVENT_METADATA, handler);
      if (!metadata?.eventName) continue;
      const event = metadata.eventName as NatsWorkerEvent;
      const bound = (handler as (...args: unknown[]) => unknown).bind(instance);
      listeners.set(event, [...(listeners.get(event) ?? []), bound]);
    }
    return listeners;
  }

  private dispatch(handlers: ((...args: unknown[]) => unknown)[] | undefined, args: unknown[]): void {
    for (const handler of handlers ?? []) {
      try {
        void Promise.resolve(handler(...args)).catch((error: Error) =>
          this.logger.error(`A worker event handler failed: ${error.message}`),
        );
      } catch (error) {
        this.logger.error(`A worker event handler failed: ${(error as Error).message}`);
      }
    }
  }
}
