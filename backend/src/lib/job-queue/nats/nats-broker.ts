import { Logger, OnApplicationShutdown } from '@nestjs/common';
import {
  AckPolicy,
  DeliverPolicy,
  jetstream,
  jetstreamManager,
  RetentionPolicy,
  StorageType,
} from '@nats-io/jetstream';
import type { JetStreamClient, JetStreamManager } from '@nats-io/jetstream';
import { Kvm } from '@nats-io/kv';
import type { KV } from '@nats-io/kv';
import { connect, nanos } from '@nats-io/transport-node';
import type { NatsConnection } from '@nats-io/transport-node';

import type { NatsSettings } from '../queue-backend';
import {
  consumerName,
  delaysBucketName,
  jobsBucketName,
  schedulersBucketName,
  streamName,
  subjectName,
} from './nats-names';
import { NatsQueue } from './nats-queue';
import { NatsScheduler } from './nats-scheduler';

/** Default in-flight cap of a queue's consumer until `setGlobalConcurrency` sets one. */
export const NATS_DEFAULT_MAX_ACK_PENDING = 1000;

/**
 * One NATS connection per process, shared by every queue: the streams, the durable consumers, the
 * job-records bucket, the repeat schedulers and the delayed attempts. Each queue is a work-queue
 * stream with one durable pull consumer, so "messages pending on the consumer" is the backlog an
 * autoscaler reads.
 */
export class NatsJobBroker implements OnApplicationShutdown {
  private readonly logger = new Logger('NatsJobBroker');
  private readonly queues = new Map<string, NatsQueue>();
  private readonly ensured = new Map<string, Promise<void>>();
  readonly scheduler: NatsScheduler;
  readonly prefix: string;
  /** Copies of each stream and bucket on a NATS cluster. */
  readonly replicas: number;
  /** Ack deadline of a delivered job; the worker extends it every third of it while the job runs. */
  readonly ackWaitMs: number;

  constructor(
    readonly connection: NatsConnection,
    readonly manager: JetStreamManager,
    readonly client: JetStreamClient,
    readonly records: KV,
    readonly schedulers: KV,
    readonly delays: KV,
    settings: NatsSettings,
  ) {
    this.prefix = settings.prefix;
    this.replicas = settings.replicas;
    this.ackWaitMs = settings.ackWaitMs;
    this.scheduler = new NatsScheduler(this);
  }

  static async connect(settings: NatsSettings): Promise<NatsJobBroker> {
    const connection = await connect({
      servers: settings.servers,
      ...settings.credentials,
      name: 'invoicerr-jobs',
    });
    const manager = await jetstreamManager(connection);
    const client = jetstream(connection);
    const kvm = new Kvm(connection);
    const bucket = { history: 1, replicas: settings.replicas };
    const records = await kvm.create(jobsBucketName(settings.prefix), bucket);
    const schedulers = await kvm.create(schedulersBucketName(settings.prefix), bucket);
    const delays = await kvm.create(delaysBucketName(settings.prefix), bucket);
    // Opening an existing bucket keeps its stream config: align its replicas by hand.
    for (const name of [jobsBucketName, schedulersBucketName, delaysBucketName]) {
      await alignReplicas(manager, `KV_${name(settings.prefix)}`, settings.replicas);
    }
    return new NatsJobBroker(connection, manager, client, records, schedulers, delays, settings);
  }

  queue(name: string): NatsQueue {
    const queue = this.queueFor(name);
    this.scheduler.start();
    return queue;
  }

  /** The queue object alone, for the scheduler's own use: it does not start the scheduler. */
  queueFor(name: string): NatsQueue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new NatsQueue(name, this);
      this.queues.set(name, queue);
    }
    return queue;
  }

  /** Creates the queue's stream and durable consumer once per process; both survive restarts. */
  ensureQueue(name: string): Promise<void> {
    let pending = this.ensured.get(name);
    if (!pending) {
      pending = this.createQueueObjects(name).catch((error) => {
        this.ensured.delete(name);
        throw error;
      });
      this.ensured.set(name, pending);
    }
    return pending;
  }

  private async createQueueObjects(name: string): Promise<void> {
    const stream = streamName(this.prefix, name);
    const existing = await this.manager.streams.info(stream).catch(() => undefined);
    if (!existing) {
      await this.manager.streams.add({
        name: stream,
        subjects: [subjectName(this.prefix, name)],
        retention: RetentionPolicy.Workqueue,
        storage: StorageType.File,
        duplicate_window: nanos(120_000),
        num_replicas: this.replicas,
      });
    } else {
      await alignReplicas(this.manager, stream, this.replicas);
    }
    const durable = consumerName(name);
    const ackWait = nanos(this.ackWaitMs);
    const consumer = await this.manager.consumers.info(stream, durable).catch(() => undefined);
    if (!consumer) {
      await this.manager.consumers.add(stream, {
        durable_name: durable,
        ack_policy: AckPolicy.Explicit,
        deliver_policy: DeliverPolicy.All,
        ack_wait: ackWait,
        max_deliver: -1,
        max_ack_pending: NATS_DEFAULT_MAX_ACK_PENDING,
      });
    } else if (consumer.config.ack_wait !== ackWait) {
      await this.manager.consumers.update(stream, durable, { ack_wait: ackWait });
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.scheduler.stop();
    try {
      await this.connection.drain();
    } catch (error) {
      this.logger.warn(`Closing the NATS connection failed: ${(error as Error).message}`);
    }
  }
}

/** Moves an existing stream to the configured replica count; a refusal leaves it running as it is. */
async function alignReplicas(manager: JetStreamManager, stream: string, replicas: number): Promise<void> {
  try {
    const info = await manager.streams.info(stream);
    if (info.config.num_replicas === replicas) return;
    await manager.streams.update(stream, { num_replicas: replicas });
  } catch (error) {
    const reason = (error as Error).message;
    new Logger('NatsJobBroker').warn(`Moving ${stream} to ${replicas} replicas failed: ${reason}`);
  }
}
