import type { JsMsg } from '@nats-io/jetstream';

import type { NatsJobBroker } from '../nats/nats-broker';
import type { NatsJob, NatsJobRecord } from '../nats/nats-job';
import type { NatsJobEnvelope, NatsQueue } from '../nats/nats-queue';
import { NatsWorker } from '../nats/nats-worker';

function fakeQueue(initial?: NatsJobRecord) {
  const records = new Map<string, NatsJobRecord>();
  if (initial) records.set(initial.id, initial);
  const published: NatsJobEnvelope[] = [];
  const queue = {
    name: 'q',
    readRecord: async (id: string) => records.get(id),
    writeRecord: async (record: NatsJobRecord) => void records.set(record.id, record),
    deleteRecord: async (id: string) => void records.delete(id),
    publish: async (envelope: NatsJobEnvelope) => void published.push(envelope),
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

function worker(queue: NatsQueue, process: (job: NatsJob) => Promise<unknown>) {
  const events: [string, ...unknown[]][] = [];
  const instance = new NatsWorker({} as NatsJobBroker, queue, process, 1, (event, ...args) =>
    events.push([event, ...args]),
  );
  return { instance, events };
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
});
