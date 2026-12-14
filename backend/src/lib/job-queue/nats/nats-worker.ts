import { Logger } from '@nestjs/common';
import type { Consumer, JsMsg } from '@nats-io/jetstream';

import type { NatsJobBroker } from './nats-broker';
import { NATS_ACK_WAIT_MS } from './nats-broker';
import { NatsJob, NatsJobRecord, shouldRemove } from './nats-job';
import { consumerName, streamName } from './nats-names';
import type { NatsJobEnvelope, NatsQueue } from './nats-queue';
import { backoffDelayMs } from './nats-timing';

export type NatsWorkerEvent = 'active' | 'completed' | 'failed';
export type NatsWorkerListener = (event: NatsWorkerEvent, ...args: unknown[]) => void;

/** Longest single wait on a delayed message before it is looked at again. */
const MAX_NAK_DELAY_MS = 60 * 60 * 1000;

/**
 * Runs one processor on one queue, `concurrency` jobs at a time in this process, with BullMQ's
 * lifecycle: a failure with attempts left is re-enqueued after the backoff and fires `failed`; the
 * last failure marks the job failed and fires `failed`; a success fires `completed`.
 */
export class NatsWorker {
  private readonly logger: Logger;
  private closing = false;
  private readonly loops: Promise<void>[] = [];

  constructor(
    private readonly broker: NatsJobBroker,
    private readonly queue: NatsQueue,
    private readonly processJob: (job: NatsJob) => Promise<unknown>,
    private readonly concurrency: number,
    private readonly emit: NatsWorkerListener,
  ) {
    this.logger = new Logger(`NatsWorker:${queue.name}`);
  }

  async start(): Promise<void> {
    await this.broker.ensureQueue(this.queue.name);
    const consumer = await this.broker.client.consumers.get(
      streamName(this.broker.prefix, this.queue.name),
      consumerName(this.queue.name),
    );
    for (let slot = 0; slot < Math.max(1, this.concurrency); slot++) this.loops.push(this.loop(consumer));
  }

  async close(): Promise<void> {
    this.closing = true;
    await Promise.allSettled(this.loops);
  }

  private async loop(consumer: Consumer): Promise<void> {
    while (!this.closing) {
      let message: JsMsg | null;
      try {
        message = await consumer.next({ expires: 5_000 });
      } catch (error) {
        if (this.closing) return;
        this.logger.warn(`Fetching a job failed: ${(error as Error).message}`);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        continue;
      }
      if (!message) continue;
      try {
        await this.handle(message);
      } catch (error) {
        // The broker could not record the outcome: leave the attempt to be redelivered, unchanged.
        this.logger.error(`Recording a job outcome failed: ${(error as Error).message}`);
        message.nak(1_000);
      }
    }
  }

  async handle(message: JsMsg): Promise<void> {
    const envelope = message.json<NatsJobEnvelope>();
    const wait = envelope.notBefore - Date.now();
    if (wait > 0) {
      message.nak(Math.min(wait, MAX_NAK_DELAY_MS));
      return;
    }
    const record = await this.queue.readRecord(envelope.id);
    // Removed (cancelled) jobs and stale redeliveries of an attempt already settled are dropped.
    if (
      !record ||
      record.attemptsMade !== envelope.attemptsMade ||
      record.state === 'completed' ||
      record.state === 'failed'
    ) {
      message.ack();
      return;
    }

    const active: NatsJobRecord = { ...record, state: 'active', processedOn: Date.now() };
    await this.queue.writeRecord(active);
    const job = new NatsJob(this.queue, active);
    this.emit('active', job);

    const heartbeat = setInterval(() => message.working(), Math.floor(NATS_ACK_WAIT_MS / 3));
    let result: unknown;
    let failure: Error | undefined;
    try {
      result = await this.processJob(job);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    } finally {
      clearInterval(heartbeat);
    }

    if (!failure) {
      const completed: NatsJobRecord = {
        ...active,
        state: 'completed',
        finishedOn: Date.now(),
        returnvalue: result,
      };
      if (shouldRemove(active.opts.removeOnComplete)) await this.queue.deleteRecord(active.id);
      else await this.queue.writeRecord(completed);
      message.ack();
      job.returnvalue = result;
      job.finishedOn = completed.finishedOn;
      this.emit('completed', job, result);
      return;
    }

    const attemptsMade = active.attemptsMade + 1;
    const attempts = active.opts.attempts ?? 1;
    job.attemptsMade = attemptsMade;
    job.failedReason = failure.message;
    if (attemptsMade < attempts) {
      const delay = backoffDelayMs(active.opts.backoff, attemptsMade);
      await this.queue.writeRecord({
        ...active,
        state: 'delayed',
        attemptsMade,
        failedReason: failure.message,
      });
      await this.queue.publish({
        id: active.id,
        attemptsMade,
        notBefore: Date.now() + delay,
        incarnation: active.timestamp,
      });
    } else {
      const failed: NatsJobRecord = {
        ...active,
        state: 'failed',
        attemptsMade,
        failedReason: failure.message,
        finishedOn: Date.now(),
      };
      if (shouldRemove(active.opts.removeOnFail)) await this.queue.deleteRecord(active.id);
      else await this.queue.writeRecord(failed);
      job.finishedOn = failed.finishedOn;
    }
    message.ack();
    this.emit('failed', job, failure);
  }
}
