import type { JsMsg } from '@nats-io/jetstream';

import type { NatsJobBroker } from '../nats/nats-broker';
import type { NatsJob, NatsJobRecord } from '../nats/nats-job';
import type { NatsJobEnvelope, NatsQueue } from '../nats/nats-queue';
import { NatsWorker } from '../nats/nats-worker';

function fakeQueue(initial: NatsJobRecord[] | NatsJobRecord = [], options: { failPublishes?: number } = {}) {
  const records = new Map<string, NatsJobRecord>();
  for (const one of Array.isArray(initial) ? initial : [initial]) records.set(one.id, one);
  const published: NatsJobEnvelope[] = [];
  let failPublishes = options.failPublishes ?? 0;
  const publish = async (envelope: NatsJobEnvelope) => {
    if (failPublishes > 0) {
      failPublishes -= 1;
      throw new Error('publish failed');
    }
    published.push(envelope);
  };
  const queue = {
    name: 'q',
    readRecord: async (id: string) => records.get(id),
    writeRecord: async (record: NatsJobRecord) => void records.set(record.id, record),
    deleteRecord: async (id: string) => void records.delete(id),
    publish,
    enqueueAttempt: publish,
  };
  return { queue: queue as unknown as NatsQueue, records, published };
}

function fakeMessage(envelope: NatsJobEnvelope) {
  const calls: string[] = [];
  const message = {
    json: () => envelope,
    ack: () => calls.push('ack'),
    nak: (ms?: number) => calls.push(`nak:${ms}`),
    working: () => calls.push('working'),
  };
  return { message: message as unknown as JsMsg, calls };
}

function record(overrides: Partial<NatsJobRecord> = {}): NatsJobRecord {
  return {
    id: 'job-1',
    name: 'run',
    data: { n: 1 },
    opts: {},
    state: 'waiting',
    attemptsMade: 0,
    timestamp: 1000,
    ...overrides,
  };
}

function envelope(overrides: Partial<NatsJobEnvelope> = {}): NatsJobEnvelope {
  return { id: 'job-1', attemptsMade: 0, notBefore: 0, incarnation: 1000, ...overrides };
}

const fakeBroker = { ackWaitMs: 60_000 } as unknown as NatsJobBroker;

function worker(queue: NatsQueue, process: (job: NatsJob) => Promise<unknown>) {
  const events: [string, ...unknown[]][] = [];
  const listener = (event: string, ...args: unknown[]) => void events.push([event, ...args]);
  const instance = new NatsWorker(fakeBroker, queue, process, 1, listener);
  return { instance, events };
}

/** What the consume loop does with one message: a handle() that throws leaves it to be redelivered. */
async function deliver(instance: NatsWorker, message: JsMsg): Promise<void> {
  try {
    await instance.handle(message);
  } catch {
    message.nak(1_000);
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function until(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`until() timed out after ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('NatsWorker.handle', () => {
  it('runs the job, records it completed and fires completed', async () => {
    const { queue, records } = fakeQueue(record());
    const { message, calls } = fakeMessage(envelope());
    const { instance, events } = worker(queue, async (job) => ({ seen: job.data }));

    await instance.handle(message);

    expect(records.get('job-1')).toMatchObject({ state: 'completed', returnvalue: { seen: { n: 1 } } });
    expect(calls).toEqual(['ack']);
    expect(events.map(([event]) => event)).toEqual(['active', 'completed']);
  });

  it('deletes the record of a completed job asked removeOnComplete', async () => {
    const { queue, records } = fakeQueue(record({ opts: { removeOnComplete: true } }));
    const { message } = fakeMessage(envelope());
    await worker(queue, async () => undefined).instance.handle(message);
    expect(records.has('job-1')).toBe(false);
  });

  it('re-enqueues a failure with attempts left after the exponential backoff and fires failed', async () => {
    const { queue, records, published } = fakeQueue(
      record({ opts: { attempts: 3, backoff: { type: 'exponential', delay: 2000 } } }),
    );
    const { message, calls } = fakeMessage(envelope());
    const { instance, events } = worker(queue, async () => {
      throw new Error('boom');
    });

    const before = Date.now();
    await instance.handle(message);

    expect(records.get('job-1')).toMatchObject({ state: 'delayed', attemptsMade: 1, failedReason: 'boom' });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ id: 'job-1', attemptsMade: 1, incarnation: 1000 });
    expect(published[0].notBefore).toBeGreaterThanOrEqual(before + 2000);
    expect(calls).toEqual(['ack']);
    const failed = events.find(([event]) => event === 'failed');
    expect(failed).toBeDefined();
    const failedJob = (failed as [string, NatsJob])[1];
    expect(failedJob.attemptsMade).toBe(1);
    expect(failedJob.opts.attempts).toBe(3);
  });

  it('marks the job failed on its last attempt', async () => {
    const { queue, records, published } = fakeQueue(record({ attemptsMade: 2, opts: { attempts: 3 } }));
    const { message } = fakeMessage(envelope({ attemptsMade: 2 }));
    await worker(queue, async () => {
      throw new Error('last');
    }).instance.handle(message);

    expect(records.get('job-1')).toMatchObject({ state: 'failed', attemptsMade: 3, failedReason: 'last' });
    expect(published).toHaveLength(0);
  });

  it('puts a message back until its delay has passed, without running it', async () => {
    const { queue } = fakeQueue(record({ state: 'delayed' }));
    const { message, calls } = fakeMessage(envelope({ notBefore: Date.now() + 30_000 }));
    let ran = false;
    await worker(queue, async () => {
      ran = true;
    }).instance.handle(message);

    expect(ran).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^nak:\d+$/);
    expect(Number(calls[0].slice(4))).toBeGreaterThan(29_000);
  });

  it('drops the message of a removed job, like a cancelled BullMQ job', async () => {
    const { queue } = fakeQueue();
    const { message, calls } = fakeMessage(envelope());
    let ran = false;
    await worker(queue, async () => {
      ran = true;
    }).instance.handle(message);
    expect(ran).toBe(false);
    expect(calls).toEqual(['ack']);
  });

  it('drops a stale redelivery of an attempt already settled', async () => {
    const { queue } = fakeQueue(record({ attemptsMade: 1, state: 'delayed' }));
    const { message, calls } = fakeMessage(envelope({ attemptsMade: 0 }));
    let ran = false;
    await worker(queue, async () => {
      ran = true;
    }).instance.handle(message);
    expect(ran).toBe(false);
    expect(calls).toEqual(['ack']);
  });

  it('does not lose a retry whose publication failed: the job still ends completed', async () => {
    const { queue, records, published } = fakeQueue(record({ opts: { attempts: 3 } }), { failPublishes: 1 });
    let calls = 0;
    const { instance } = worker(queue, async () => {
      calls += 1;
      if (calls < 3) throw new Error(`attempt ${calls}`);
      return 'ok';
    });

    const first = fakeMessage(envelope());
    await deliver(instance, first.message);
    expect(first.calls).toContain('nak:1000');

    // The same message comes back after the nak; this time the retry is published.
    await deliver(instance, fakeMessage(envelope()).message);
    expect(published).toHaveLength(1);
    expect(records.get('job-1')?.state).toBe('delayed');

    await deliver(instance, fakeMessage(published[0]).message);
    expect(records.get('job-1')).toMatchObject({ state: 'completed', returnvalue: 'ok' });
  });

  it('runs a retry whose envelope is ahead of a record that missed its last write', async () => {
    const { queue, records } = fakeQueue(record({ state: 'active', attemptsMade: 0, opts: { attempts: 3 } }));
    const { message, calls } = fakeMessage(envelope({ attemptsMade: 1 }));
    let seenAttempts = -1;
    await worker(queue, async (job) => {
      seenAttempts = job.attemptsMade;
    }).instance.handle(message);

    expect(seenAttempts).toBe(1);
    expect(records.get('job-1')).toMatchObject({ state: 'completed', attemptsMade: 1 });
    expect(calls).toEqual(['ack']);
  });

  it('fails a job redelivered twice while recorded active, like a BullMQ stalled job', async () => {
    const { queue, records } = fakeQueue(record({ state: 'active', processedOn: 500 }));
    const hang = deferred();
    let runs = 0;
    const { instance, events } = worker(queue, async () => {
      runs += 1;
      if (runs === 1) await hang.promise;
    });

    // First redelivery: the process that held the job died; it runs again, counted as one stall.
    const firstRedelivery = fakeMessage(envelope());
    const running = instance.handle(firstRedelivery.message);
    await until(() => runs === 1);
    expect(records.get('job-1')).toMatchObject({ state: 'active', stalledCount: 1 });

    // Second redelivery while still recorded active: past maxStalledCount, the job fails.
    const secondRedelivery = fakeMessage(envelope());
    await instance.handle(secondRedelivery.message);

    expect(runs).toBe(1);
    expect(records.get('job-1')).toMatchObject({
      state: 'failed',
      failedReason: 'job stalled more than allowable limit',
    });
    expect(secondRedelivery.calls).toEqual(['ack']);
    const failed = events.filter(([event]) => event === 'failed');
    expect(failed).toHaveLength(1);
    expect((failed[0][2] as Error).message).toBe('job stalled more than allowable limit');

    hang.resolve();
    await running;
  });
});

describe('NatsWorker consumption', () => {
  it('pulls up to its concurrency in one request and runs those jobs in parallel', async () => {
    const { queue } = fakeQueue([record({ id: 'a' }), record({ id: 'b' })]);
    const pending = [fakeMessage(envelope({ id: 'a' })).message, fakeMessage(envelope({ id: 'b' })).message];
    const requested: number[] = [];
    const consumer = {
      fetch: async ({ max_messages }: { max_messages: number }) => {
        requested.push(max_messages);
        const batch = pending.splice(0, max_messages);
        return (async function* () {
          if (batch.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
          yield* batch;
        })();
      },
    };
    const broker = {
      ackWaitMs: 60_000,
      prefix: 'p',
      ensureQueue: async () => undefined,
      client: { consumers: { get: async () => consumer } },
    } as unknown as NatsJobBroker;

    const release = deferred();
    let running = 0;
    let peak = 0;
    const instance = new NatsWorker(
      broker,
      queue,
      async () => {
        running += 1;
        peak = Math.max(peak, running);
        await release.promise;
        running -= 1;
      },
      2,
      () => undefined,
    );

    await instance.start();
    try {
      await until(() => peak === 2);
      expect(requested[0]).toBe(2);
    } finally {
      release.resolve();
      await instance.close();
    }
  });
});
