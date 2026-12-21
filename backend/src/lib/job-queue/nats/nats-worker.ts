import { Logger } from '@nestjs/common';
import type { Consumer, ConsumerMessages, JsMsg } from '@nats-io/jetstream';

import type { NatsJobBroker } from './nats-broker';
import { NatsJob, NatsJobRecord, shouldRemove } from './nats-job';
import { consumerName, streamName } from './nats-names';
import type { NatsJobEnvelope, NatsQueue } from './nats-queue';
import { backoffDelayMs } from './nats-timing';

export type NatsWorkerEvent = 'active' | 'completed' | 'failed';
export type NatsWorkerListener = (event: NatsWorkerEvent, ...args: unknown[]) => void;

/** Longest single wait on a delayed message before it is looked at again. */
const MAX_NAK_DELAY_MS = 60 * 60 * 1000;

/** BullMQ's default `maxStalledCount`: a job found stalled more often than this fails. */
export const NATS_MAX_STALLED_COUNT = 1;
export const NATS_STALLED_REASON = 'job stalled more than allowable limit';

/**
 * False for a delivery to drop: a removed (cancelled) job, a settled job or a stale redelivery of an
 * earlier attempt.
 */
function isLiveDelivery(
  record: NatsJobRecord | undefined,
  envelope: NatsJobEnvelope,
): record is NatsJobRecord {
  if (!record) return false;
  if (record.state === 'completed' || record.state === 'failed') return false;
  return envelope.attemptsMade >= record.attemptsMade;
}

/**
 * Runs one processor on one queue, `concurrency` jobs at a time in this process, with BullMQ's
 * lifecycle: a failure with attempts left is re-enqueued after the backoff and fires `failed`; the
 * last failure marks the job failed and fires `failed`; a success fires `completed`.
 */
export class NatsWorker {
  private readonly logger: Logger;
  private closing = false;
  private running?: Promise<void>;
  private batch?: ConsumerMessages;
  private readonly inFlight = new Set<Promise<void>>();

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
    this.running = this.consume(consumer);
  }

  async close(): Promise<void> {
    this.closing = true;
    if (typeof this.batch?.stop === 'function') this.batch.stop();
    await this.running;
    await Promise.allSettled([...this.inFlight]);
  }

  /**
   * One pull request per round for as many messages as there are free slots. A `fetch` rather than
   * `consume`: a message buffered in the process but not yet started gets no heartbeat, so its ack
   * deadline would run out and count as a stall.
   */
  private async consume(consumer: Consumer): Promise<void> {
    const slots = Math.max(1, this.concurrency);
    while (!this.closing) {
      if (this.inFlight.size >= slots) {
        await Promise.race(this.inFlight);
        continue;
      }
      try {
        this.batch = await consumer.fetch({ max_messages: slots - this.inFlight.size, expires: 5_000 });
        for await (const message of this.batch) this.run(message);
      } catch (error) {
        if (this.closing) return;
        this.logger.warn(`Fetching jobs failed: ${(error as Error).message}`);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      } finally {
        this.batch = undefined;
      }
    }
  }

  private run(message: JsMsg): void {
    const work = this.handle(message)
      .catch((error: Error) => {
        // The broker could not record the outcome: leave the attempt to be redelivered, unchanged.
        this.logger.error(`Recording a job outcome failed: ${error.message}`);
        message.nak(1_000);
      })
      .finally(() => this.inFlight.delete(work));
    this.inFlight.add(work);
  }

  async handle(message: JsMsg): Promise<void> {
    const envelope = message.json<NatsJobEnvelope>();
    const wait = envelope.notBefore - Date.now();
    if (wait > 0) {
      message.nak(Math.min(wait, MAX_NAK_DELAY_MS));
      return;
    }
    const record = await this.queue.readRecord(envelope.id);
    if (!isLiveDelivery(record, envelope)) {
      message.ack();
      return;
    }

    // Still active on the same attempt: the process that ran it died or missed its ack deadline.
    const stalled = record.state === 'active' && record.attemptsMade === envelope.attemptsMade;
    const stalledCount = (record.stalledCount ?? 0) + (stalled ? 1 : 0);
    if (stalledCount > NATS_MAX_STALLED_COUNT) {
      await this.failStalled(record, stalledCount, message);
      return;
    }

    // The envelope wins over the record: a retry is published before its record is written.
    const active: NatsJobRecord = {
      ...record,
      attemptsMade: envelope.attemptsMade,
      state: 'active',
      processedOn: Date.now(),
      ...(stalledCount > 0 ? { stalledCount } : {}),
    };
    await this.queue.writeRecord(active);
    const job = new NatsJob(this.queue, active);
    this.emit('active', job);

    const heartbeat = setInterval(() => message.working(), Math.floor(this.broker.ackWaitMs / 3));
    let result: unknown;
    let failure: Error | undefined;
    try {
      result = await this.processJob(job);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    } finally {
      clearInterval(heartbeat);
    }

    if (failure) await this.recordFailure(active, job, failure, message);
    else await this.recordCompletion(active, job, result, message);
  }

  private async recordCompletion(
    active: NatsJobRecord,
    job: NatsJob,
    result: unknown,
    message: JsMsg,
  ): Promise<void> {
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
  }

  private async recordFailure(
    active: NatsJobRecord,
    job: NatsJob,
    failure: Error,
    message: JsMsg,
  ): Promise<void> {
    const attemptsMade = active.attemptsMade + 1;
    const attempts = active.opts.attempts ?? 1;
    job.attemptsMade = attemptsMade;
    job.failedReason = failure.message;
    if (attemptsMade < attempts) {
      const delay = backoffDelayMs(active.opts.backoff, attemptsMade);
      // Publish first: if it fails, the message is redelivered with the record unchanged. The
      // record write after the ack may fail too; the retry's envelope already carries attemptsMade.
      await this.queue.enqueueAttempt({
        id: active.id,
        attemptsMade,
        notBefore: Date.now() + delay,
        incarnation: active.timestamp,
      });
      message.ack();
      await this.queue
        .writeRecord({ ...active, state: 'delayed', attemptsMade, failedReason: failure.message })
        .catch((error: Error) =>
          this.logger.warn(`Recording the retry of job ${active.id} failed: ${error.message}`),
        );
      this.emit('failed', job, failure);
      return;
    }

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
    message.ack();
    this.emit('failed', job, failure);
  }

  private async failStalled(record: NatsJobRecord, stalledCount: number, message: JsMsg): Promise<void> {
    const failure = new Error(NATS_STALLED_REASON);
    const failed: NatsJobRecord = {
      ...record,
      state: 'failed',
      stalledCount,
      failedReason: failure.message,
      finishedOn: Date.now(),
    };
    if (shouldRemove(record.opts.removeOnFail)) await this.queue.deleteRecord(record.id);
    else await this.queue.writeRecord(failed);
    message.ack();
    this.emit('failed', new NatsJob(this.queue, failed), failure);
  }
}
