import { randomUUID } from 'node:crypto';

import { headers } from '@nats-io/transport-node';

import type { NatsJobBroker } from './nats-broker';
import { NatsJob, NatsJobOptions, NatsJobRecord, NatsJobStore } from './nats-job';
import {
  consumerName,
  delayKey,
  jobKey,
  schedulerKey,
  schedulerKeyFilter,
  streamName,
  subjectName,
} from './nats-names';
import { NATS_SCHEDULER_TICK_MS } from './nats-scheduler';
import { currentSlot, nextSlot, RepeatSpec } from './nats-timing';

/** What travels on the stream: a pointer to the job record and the attempt it is for. */
export interface NatsJobEnvelope {
  id: string;
  attemptsMade: number;
  notBefore: number;
  incarnation: number;
}

/** An attempt waiting in the delays bucket until the scheduler publishes it. */
export interface NatsDelayedAttempt {
  queue: string;
  envelope: NatsJobEnvelope;
}

export interface NatsAddOptions extends NatsJobOptions {
  repeat?: RepeatSpec;
}

export interface NatsSchedulerEntry {
  key: string;
  queue: string;
  name: string;
  data: unknown;
  opts: NatsJobOptions;
  every?: number;
  pattern?: string;
  tz?: string;
  lastSlot: number;
  next: number;
}

/** The fields of a BullMQ `JobSchedulerJson` that `retireSupersededRepeatables` and the backup status read. */
export interface NatsJobSchedulerJson {
  key: string;
  name: string;
  every?: number;
  pattern?: string;
  tz?: string;
  next: number;
}

/**
 * The part of BullMQ's `Queue` this codebase calls (`add`, `getJob`, `getJobSchedulers`,
 * `removeJobScheduler`, `setGlobalConcurrency`), on NATS JetStream. Injected under the same
 * `@InjectQueue()` token as the BullMQ queue it replaces.
 */
export class NatsQueue implements NatsJobStore {
  readonly opts: Record<string, never> = {};

  constructor(
    readonly name: string,
    private readonly broker: NatsJobBroker,
  ) {}

  async add<Data>(jobName: string, data: Data, opts: NatsAddOptions = {}): Promise<NatsJob<Data>> {
    const { repeat, ...jobOpts } = opts;
    if (repeat) return this.upsertScheduler(jobName, data, jobOpts, repeat);
    await this.broker.ensureQueue(this.name);
    return this.createJob(jobName, data, jobOpts, jobOpts.jobId ?? randomUUID());
  }

  /** BullMQ semantics: adding an id that already exists returns the existing job and enqueues nothing. */
  async createJob<Data>(
    jobName: string,
    data: Data,
    opts: NatsJobOptions,
    jobId: string,
  ): Promise<NatsJob<Data>> {
    const now = Date.now();
    const delay = Math.max(0, opts.delay ?? 0);
    const record: NatsJobRecord = {
      id: jobId,
      name: jobName,
      data,
      opts,
      state: delay > 0 ? 'delayed' : 'waiting',
      attemptsMade: 0,
      timestamp: now,
    };
    const key = jobKey(this.name, jobId);
    try {
      await this.broker.records.create(key, JSON.stringify(record));
    } catch (error) {
      const existing = await this.getJob<Data>(jobId);
      if (existing) return existing;
      throw error;
    }
    try {
      await this.enqueueAttempt({ id: jobId, attemptsMade: 0, notBefore: now + delay, incarnation: now });
    } catch (error) {
      // A record without a message would never run and would block a retry of the same id.
      await this.broker.records.delete(key).catch(() => undefined);
      throw error;
    }
    return new NatsJob<Data>(this, record);
  }

  async getJob<Data = unknown>(jobId: string): Promise<NatsJob<Data> | undefined> {
    const record = await this.readRecord(jobId);
    return record ? new NatsJob<Data>(this, record) : undefined;
  }

  async readRecord(jobId: string): Promise<NatsJobRecord | undefined> {
    const entry = await this.broker.records.get(jobKey(this.name, jobId));
    if (!entry || entry.operation !== 'PUT') return undefined;
    return entry.json<NatsJobRecord>();
  }

  async writeRecord(record: NatsJobRecord): Promise<void> {
    await this.broker.records.put(jobKey(this.name, record.id), JSON.stringify(record));
  }

  async deleteRecord(jobId: string): Promise<void> {
    await this.broker.records.delete(jobKey(this.name, jobId));
  }

  /**
   * Puts one attempt of a job on the stream, or in the delays bucket when it is due later than the
   * next scheduler tick: a delayed message on the stream would hold a slot of the consumer's
   * `max_ack_pending`, so a delayed job could block the global concurrency.
   */
  async enqueueAttempt(envelope: NatsJobEnvelope, now: number = Date.now()): Promise<void> {
    if (envelope.notBefore - now <= NATS_SCHEDULER_TICK_MS) {
      await this.publish(envelope);
      return;
    }
    const key = delayKey(this.name, envelope.id, envelope.incarnation, envelope.attemptsMade);
    const delayed: NatsDelayedAttempt = { queue: this.name, envelope };
    await this.broker.delays.put(key, JSON.stringify(delayed));
  }

  async publish(envelope: NatsJobEnvelope): Promise<void> {
    const msgHeaders = headers();
    msgHeaders.set('Invoicerr-Job-Id', envelope.id);
    await this.broker.client.publish(subjectName(this.broker.prefix, this.name), JSON.stringify(envelope), {
      msgID: `${envelope.id}:${envelope.incarnation}:${envelope.attemptsMade}`,
      headers: msgHeaders,
    });
  }

  /**
   * Cluster-wide cap on jobs running at once: the consumer's `max_ack_pending`, which the server
   * enforces across every worker process, like BullMQ's own global concurrency stored in Redis.
   */
  async setGlobalConcurrency(concurrency: number): Promise<void> {
    await this.broker.ensureQueue(this.name);
    const stream = streamName(this.broker.prefix, this.name);
    await this.broker.manager.consumers.update(stream, consumerName(this.name), {
      max_ack_pending: concurrency,
    });
  }

  async getJobSchedulers(): Promise<NatsJobSchedulerJson[]> {
    const entries = await this.readSchedulers();
    return entries.map((entry) => ({
      key: entry.key,
      name: entry.name,
      every: entry.every,
      pattern: entry.pattern,
      tz: entry.tz,
      next: entry.next,
    }));
  }

  async removeJobScheduler(key: string): Promise<boolean> {
    const kvKey = schedulerKey(this.name, key);
    const entry = await this.broker.schedulers.get(kvKey);
    if (!entry || entry.operation !== 'PUT') return false;
    await this.broker.schedulers.delete(kvKey);
    return true;
  }

  async readSchedulers(): Promise<NatsSchedulerEntry[]> {
    const keys: string[] = [];
    for await (const key of await this.broker.schedulers.keys(schedulerKeyFilter(this.name))) keys.push(key);
    const entries: NatsSchedulerEntry[] = [];
    for (const key of keys) {
      const entry = await this.broker.schedulers.get(key);
      if (entry && entry.operation === 'PUT') entries.push(entry.json<NatsSchedulerEntry>());
    }
    return entries;
  }

  /**
   * A repeat is stored once, keyed like BullMQ's own legacy repeat key (name, id, zone, cadence), so
   * a changed cadence is a new key `retireSupersededRepeatables` then removes the old one of. The
   * first firing is the next slot, never one already past.
   */
  private async upsertScheduler<Data>(
    jobName: string,
    data: Data,
    opts: NatsJobOptions,
    repeat: RepeatSpec,
  ): Promise<NatsJob<Data>> {
    await this.broker.ensureQueue(this.name);
    const key = `${jobName}:${opts.jobId ?? ''}:${repeat.tz ?? ''}:${repeat.pattern ?? repeat.every ?? ''}`;
    const now = Date.now();
    const slot = currentSlot(repeat, now);
    const entry: NatsSchedulerEntry = {
      key,
      queue: this.name,
      name: jobName,
      data,
      opts: { ...opts, jobId: undefined },
      every: repeat.every ?? undefined,
      pattern: repeat.pattern ?? undefined,
      tz: repeat.tz ?? undefined,
      lastSlot: slot,
      next: nextSlot(repeat, slot),
    };
    const kvKey = schedulerKey(this.name, key);
    const existing = await this.broker.schedulers.get(kvKey);
    if (existing && existing.operation === 'PUT') {
      const stored = existing.json<NatsSchedulerEntry>();
      await this.broker.schedulers.update(
        kvKey,
        JSON.stringify({ ...entry, lastSlot: stored.lastSlot, next: stored.next }),
        existing.revision,
      );
    } else {
      // Two processes booting together both try to create it; the loser keeps the winner's entry.
      await this.broker.schedulers.create(kvKey, JSON.stringify(entry)).catch(() => undefined);
    }
    return new NatsJob<Data>(this, {
      id: `repeat:${key}:${entry.next}`,
      name: jobName,
      data,
      opts,
      state: 'delayed',
      attemptsMade: 0,
      timestamp: now,
    });
  }
}
