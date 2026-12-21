import type { JsMsg } from '@nats-io/jetstream';
import { vi } from 'vitest';

import type { NatsJobBroker } from '../nats/nats-broker';
import type { NatsJobRecord } from '../nats/nats-job';
import type { NatsJobEnvelope, NatsQueue } from '../nats/nats-queue';
import { NatsWorker } from '../nats/nats-worker';

function record(overrides: Partial<NatsJobRecord> = {}): NatsJobRecord {
  return {
    id: 'job-1',
    name: 'work',
    data: {},
    opts: {},
    state: 'waiting',
    attemptsMade: 0,
    timestamp: 0,
    ...overrides,
  };
}

function setup(stored: NatsJobRecord | undefined, envelope: Partial<NatsJobEnvelope> = {}) {
  const queue = {
    name: 'q',
    readRecord: vi.fn().mockResolvedValue(stored),
    writeRecord: vi.fn().mockResolvedValue(undefined),
    deleteRecord: vi.fn().mockResolvedValue(undefined),
  } as unknown as NatsQueue;
  const broker = { ackWaitMs: 30_000 } as unknown as NatsJobBroker;
  const processJob = vi.fn().mockResolvedValue('done');
  const emit = vi.fn();
  const message = {
    json: () => ({ id: 'job-1', attemptsMade: 0, notBefore: 0, incarnation: 0, ...envelope }),
    ack: vi.fn(),
    nak: vi.fn(),
    working: vi.fn(),
  } as unknown as JsMsg;
  const worker = new NatsWorker(broker, queue, processJob, 1, emit);
  return { worker, message, processJob };
}

describe('NatsWorker.handle delivery filter', () => {
  it.each([
    ['a removed job', undefined, {}],
    ['a completed job', record({ state: 'completed' }), {}],
    ['a failed job', record({ state: 'failed' }), {}],
    ['a stale redelivery of an earlier attempt', record({ attemptsMade: 2 }), { attemptsMade: 1 }],
  ])('acks and drops %s', async (_label, stored, envelope) => {
    const { worker, message, processJob } = setup(stored, envelope);
    await worker.handle(message);
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(processJob).not.toHaveBeenCalled();
  });

  it('runs a waiting job on its current attempt', async () => {
    const { worker, message, processJob } = setup(record({ attemptsMade: 1 }), { attemptsMade: 1 });
    await worker.handle(message);
    expect(processJob).toHaveBeenCalledTimes(1);
    expect(message.ack).toHaveBeenCalledTimes(1);
  });
});
