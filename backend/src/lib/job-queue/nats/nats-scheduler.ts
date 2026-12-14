import { Logger } from '@nestjs/common';

import type { NatsJobBroker } from './nats-broker';
import type { NatsSchedulerEntry } from './nats-queue';
import { currentSlot, nextSlot } from './nats-timing';

/** How often a process looks for a due repeat. Repeats here run every few minutes at the finest. */
export const NATS_SCHEDULER_TICK_MS = 5_000;

/**
 * Fires the repeats stored in the schedulers bucket. Every process connected to NATS ticks, API
 * included, so repeats keep firing while the worker pool is scaled to zero; a compare-and-set on
 * the entry's revision makes exactly one process enqueue each slot.
 */
export class NatsScheduler {
  private readonly logger = new Logger('NatsScheduler');
  private timer?: NodeJS.Timeout;
  private running = false;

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
        if (await this.fireIfDue(key, now)) fired += 1;
      }
    } catch (error) {
      this.logger.warn(`Repeat scheduler tick failed: ${(error as Error).message}`);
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
    const claimed: NatsSchedulerEntry = { ...entry, lastSlot: slot, next: nextSlot(entry, slot) };
    try {
      await this.broker.schedulers.update(kvKey, JSON.stringify(claimed), stored.revision);
    } catch {
      return false;
    }
    const queue = this.broker.queue(entry.queue);
    await this.broker.ensureQueue(entry.queue);
    await queue.createJob(entry.name, entry.data, entry.opts, `repeat:${entry.key}:${slot}`);
    return true;
  }
}
