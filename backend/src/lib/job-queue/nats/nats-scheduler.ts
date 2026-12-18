import { Logger } from '@nestjs/common';

import { recordNatsJobRecordsBucket } from '../../../observability/metrics';
import type { NatsJobBroker } from './nats-broker';
import { keepPolicy, NatsJobRecord } from './nats-job';
import type { NatsDelayedAttempt, NatsSchedulerEntry } from './nats-queue';
import { currentSlot, nextSlot } from './nats-timing';

/** How often a process looks for a due repeat or delayed attempt. */
export const NATS_SCHEDULER_TICK_MS = 5_000;

/** How often a process applies `removeOnComplete` and `removeOnFail` to the finished jobs. */
export const NATS_RETENTION_INTERVAL_MS = 60_000;

interface FinishedRecord {
  key: string;
  revision: number;
  record: NatsJobRecord;
}

/**
 * Fires the repeats stored in the schedulers bucket and publishes the delayed attempts that come
 * due. Every process connected to NATS ticks, API included, so repeats keep firing while the worker
 * pool is scaled to zero. A repeat job's id is per slot, so processes racing on a slot create it
 * once, and the stream's duplicate window drops a delayed attempt published twice.
 */
export class NatsScheduler {
  private readonly logger = new Logger('NatsScheduler');
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastRetention = 0;

  constructor(private readonly broker: NatsJobBroker) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), NATS_SCHEDULER_TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(now: number = Date.now()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let fired = 0;
    try {
      const keys: string[] = [];
      for await (const key of await this.broker.schedulers.keys()) keys.push(key);
      for (const key of keys) {
        try {
          if (await this.fireIfDue(key, now)) fired += 1;
        } catch (error) {
          this.logger.warn(`Firing repeat ${key} failed: ${(error as Error).message}`);
        }
      }
    } catch (error) {
      this.logger.warn(`Repeat scheduler tick failed: ${(error as Error).message}`);
    }
    try {
      await this.publishDueDelays(now);
      if (now - this.lastRetention >= NATS_RETENTION_INTERVAL_MS) {
        this.lastRetention = now;
        await this.sweepRetention(now);
      }
    } catch (error) {
      this.logger.warn(`Publishing delayed jobs or applying retention failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
    return fired;
  }

  private async fireIfDue(kvKey: string, now: number): Promise<boolean> {
    const stored = await this.broker.schedulers.get(kvKey);
    if (!stored || stored.operation !== 'PUT') return false;
    const entry = stored.json<NatsSchedulerEntry>();
    const slot = currentSlot(entry, now);
    if (slot <= entry.lastSlot) return false;
    // The job first: its id is per slot, so a second process creating it gets the existing job,
    // and a failed creation leaves the slot unclaimed for the next tick.
    await this.broker.ensureQueue(entry.queue);
    const queue = this.broker.queueFor(entry.queue);
    await queue.createJob(entry.name, entry.data, entry.opts, `repeat:${entry.key}:${slot}`);
    const claimed: NatsSchedulerEntry = { ...entry, lastSlot: slot, next: nextSlot(entry, slot) };
    try {
      await this.broker.schedulers.update(kvKey, JSON.stringify(claimed), stored.revision);
    } catch {
      return false;
    }
    return true;
  }

  /** Moves the attempts due before the next tick to their stream; the worker holds them to the ms. */
  async publishDueDelays(now: number = Date.now()): Promise<number> {
    const keys: string[] = [];
    for await (const key of await this.broker.delays.keys()) keys.push(key);
    let published = 0;
    for (const key of keys) {
      const stored = await this.broker.delays.get(key);
      if (!stored || stored.operation !== 'PUT') continue;
      const { queue, envelope } = stored.json<NatsDelayedAttempt>();
      if (envelope.notBefore - now > NATS_SCHEDULER_TICK_MS) continue;
      try {
        await this.broker.ensureQueue(queue);
        await this.broker.queueFor(queue).publish(envelope);
      } catch (error) {
        this.logger.warn(`Publishing delayed job ${envelope.id} failed: ${(error as Error).message}`);
        continue;
      }
      await this.broker.delays.delete(key, { previousSeq: stored.revision }).catch(() => undefined);
      published += 1;
    }
    return published;
  }

  /**
   * BullMQ's `KeepJobs` per queue and terminal state: of the finished jobs, keeps those younger than
   * `age` seconds and the `count` most recent, each under the option it was added with. A delete
   * carries the revision read, so a record rewritten meanwhile is left alone.
   */
  async sweepRetention(now: number = Date.now()): Promise<number> {
    let removed = 0;
    for (const finished of (await this.finishedGroups()).values()) {
      finished.sort((a, b) => (b.record.finishedOn ?? 0) - (a.record.finishedOn ?? 0));
      for (const [index, { key, revision, record }] of finished.entries()) {
        if (!isPastRetention(record, index, now)) continue;
        await this.broker.records.delete(key, { previousSeq: revision }).catch(() => undefined);
        removed += 1;
      }
    }

    const status = await this.broker.records.status();
    recordNatsJobRecordsBucket(status.size, status.values);
    return removed;
  }

  /** The finished records, grouped per queue and terminal state (`<queue>:<state>`). */
  private async finishedGroups(): Promise<Map<string, FinishedRecord[]>> {
    const keys: string[] = [];
    for await (const key of await this.broker.records.keys()) keys.push(key);
    const groups = new Map<string, FinishedRecord[]>();
    for (const key of keys) {
      const stored = await this.broker.records.get(key);
      if (!stored || stored.operation !== 'PUT') continue;
      const record = stored.json<NatsJobRecord>();
      if (record.state !== 'completed' && record.state !== 'failed') continue;
      const group = `${key.slice(0, key.indexOf('.'))}:${record.state}`;
      const finished = groups.get(group) ?? [];
      finished.push({ key, revision: stored.revision, record });
      groups.set(group, finished);
    }
    return groups;
  }
}

/**
 * Whether a finished record, at `index` in its group sorted newest first, falls outside the
 * `removeOnComplete` or `removeOnFail` option it was added with.
 */
function isPastRetention(record: NatsJobRecord, index: number, now: number): boolean {
  const option = record.state === 'completed' ? record.opts.removeOnComplete : record.opts.removeOnFail;
  const keep = keepPolicy(option);
  if (!keep) return false;
  const tooMany = keep.count !== undefined && index >= keep.count;
  const tooOld = keep.age !== undefined && now - (record.finishedOn ?? 0) > keep.age * 1_000;
  return tooMany || tooOld;
}
