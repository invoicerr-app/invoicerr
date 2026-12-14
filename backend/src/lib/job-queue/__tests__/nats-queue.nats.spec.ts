import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { JobQueueModule } from '../job-queue.module';
import { NatsJobBroker } from '../nats/nats-broker';
import type { NatsJob } from '../nats/nats-job';
import { consumerName, streamName } from '../nats/nats-names';
import { NatsQueue } from '../nats/nats-queue';
import { NatsWorker } from '../nats/nats-worker';
import { readNatsSettings } from '../queue-backend';

/**
 * Against a real NATS server with JetStream (`nats -js`): runs only with `NATS_INTEGRATION=1`
 * and `NATS_URL`, which the CI `nats-integration` job sets.
 */
const natsDescribe = process.env.NATS_INTEGRATION === '1' && process.env.NATS_URL ? describe : describe.skip;

async function waitFor<T>(
  check: () => Promise<T | undefined> | T | undefined,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await check();
    if (result !== undefined) return result;
    if (Date.now() > deadline) throw new Error(`waitFor() timed out after ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

natsDescribe('NATS JetStream job queue', () => {
  const prefix = `t${Date.now()}`;
  let broker: NatsJobBroker;
  const workers: NatsWorker[] = [];

  beforeAll(async () => {
    broker = await NatsJobBroker.connect({ ...readNatsSettings(), prefix });
  });

  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.close()));
  });

  afterAll(async () => {
    await broker.onApplicationShutdown();
  });

  async function startWorker(queue: NatsQueue, process: (job: NatsJob) => Promise<unknown>, concurrency = 1) {
    const events: [string, NatsJob, unknown][] = [];
    const worker = new NatsWorker(broker, queue, process, concurrency, (event, job, extra) =>
      events.push([event, job as NatsJob, extra]),
    );
    await worker.start();
    workers.push(worker);
    return events;
  }

  it('delivers a job to the worker and records it completed', async () => {
    const queue = broker.queue('basic');
    const events = await startWorker(queue, async (job) => (job.data as { n: number }).n * 2);

    const job = await queue.add('run', { n: 21 }, { jobId: 'basic-1' });
    await waitFor(() => events.find(([event]) => event === 'completed'));

    expect(await job.getState()).toBe('completed');
    expect((await queue.getJob('basic-1'))?.returnvalue).toBe(42);
  });

  it('retries a failing job with its backoff, then succeeds', async () => {
    const queue = broker.queue('retry');
    let calls = 0;
    const events = await startWorker(queue, async () => {
      calls += 1;
      if (calls < 3) throw new Error(`attempt ${calls}`);
      return 'ok';
    });

    await queue.add('run', {}, { jobId: 'retry-1', attempts: 3, backoff: { type: 'fixed', delay: 300 } });
    await waitFor(() => events.find(([event]) => event === 'completed'));

    expect(calls).toBe(3);
    expect(events.filter(([event]) => event === 'failed').map(([, job]) => job.attemptsMade)).toEqual([1, 2]);
  });

  it('marks a job failed once its attempts are spent', async () => {
    const queue = broker.queue('exhaust');
    const events = await startWorker(queue, async () => {
      throw new Error('always');
    });

    await queue.add('run', {}, { jobId: 'exhaust-1', attempts: 2, backoff: 100 });
    await waitFor(() => events.filter(([event]) => event === 'failed')[1]);

    const stored = await queue.getJob('exhaust-1');
    expect(await stored?.getState()).toBe('failed');
    expect(stored?.failedReason).toBe('always');
  });

  it('holds a delayed job until its delay has passed', async () => {
    const queue = broker.queue('delay');
    const ran: number[] = [];
    await startWorker(queue, async () => void ran.push(Date.now()));

    const addedAt = Date.now();
    await queue.add('run', {}, { delay: 1_500 });
    await waitFor(() => ran[0]);

    expect(ran[0] - addedAt).toBeGreaterThanOrEqual(1_400);
  });

  it('enqueues an id that already exists only once, and again after it is removed', async () => {
    const queue = broker.queue('dedupe');
    let calls = 0;
    const events = await startWorker(queue, async () => {
      calls += 1;
    });

    await queue.add('run', {}, { jobId: 'same' });
    await queue.add('run', {}, { jobId: 'same' });
    await waitFor(() => events.find(([event]) => event === 'completed'));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(calls).toBe(1);

    await (await queue.getJob('same'))?.remove();
    await queue.add('run', {}, { jobId: 'same' });
    await waitFor(() => events.filter(([event]) => event === 'completed')[1]);
    expect(calls).toBe(2);
  });

  it('sets the cluster-wide concurrency on the consumer', async () => {
    const queue = broker.queue('global');
    await queue.setGlobalConcurrency(2);
    const info = await broker.manager.consumers.info(streamName(prefix, 'global'), consumerName('global'));
    expect(info.config.max_ack_pending).toBe(2);
  });

  it('fires each repeat slot exactly once across processes', async () => {
    const other = await NatsJobBroker.connect({ ...readNatsSettings(), prefix });
    try {
      const queue = broker.queue('repeat');
      await queue.add('sweep', {}, { jobId: 'sweep-id', repeat: { every: 60_000 }, attempts: 1 });
      await other
        .queue('repeat')
        .add('sweep', {}, { jobId: 'sweep-id', repeat: { every: 60_000 }, attempts: 1 });

      const [scheduler] = await queue.getJobSchedulers();
      expect(scheduler).toMatchObject({ name: 'sweep', every: 60_000 });

      const later = scheduler.next + 1;
      const fired = await Promise.all([broker.scheduler.tick(later), other.scheduler.tick(later)]);
      expect(fired[0] + fired[1]).toBe(1);

      let calls = 0;
      await startWorker(queue, async () => {
        calls += 1;
      });
      await waitFor(() => (calls === 1 ? true : undefined));

      expect(await queue.removeJobScheduler(scheduler.key)).toBe(true);
      expect(await queue.getJobSchedulers()).toEqual([]);
    } finally {
      await other.onApplicationShutdown();
    }
  });

  it('wires @InjectQueue and @Processor through Nest with JOB_QUEUE_BACKEND=nats', async () => {
    const previous = { backend: process.env.JOB_QUEUE_BACKEND, prefix: process.env.NATS_QUEUE_PREFIX };
    process.env.JOB_QUEUE_BACKEND = 'nats';
    process.env.NATS_QUEUE_PREFIX = `${prefix}nest`;
    const seen: string[] = [];
    const failures: number[] = [];

    @Processor('nest-wired', { concurrency: 2 })
    class WiredProcessor extends WorkerHost {
      async process(job: NatsJob): Promise<void> {
        if (job.name === 'fail') throw new Error('expected');
        seen.push(job.name);
      }

      @OnWorkerEvent('failed')
      onFailed(job: NatsJob): void {
        failures.push(job.attemptsMade);
      }
    }

    @Injectable()
    class Producer {
      constructor(@InjectQueue('nest-wired') readonly queue: NatsQueue) {}
    }

    const moduleRef = await Test.createTestingModule({
      imports: [JobQueueModule.forRoot(), JobQueueModule.registerQueue({ name: 'nest-wired' })],
      providers: [WiredProcessor, Producer],
    }).compile();
    await moduleRef.init();
    try {
      const producer = moduleRef.get(Producer);
      await producer.queue.add('ok', {});
      await producer.queue.add('fail', {}, { attempts: 1 });
      await waitFor(() => (seen.length === 1 && failures.length === 1 ? true : undefined));
      expect(seen).toEqual(['ok']);
      expect(failures).toEqual([1]);
    } finally {
      await moduleRef.close();
      process.env.JOB_QUEUE_BACKEND = previous.backend;
      process.env.NATS_QUEUE_PREFIX = previous.prefix;
      if (previous.backend === undefined) delete process.env.JOB_QUEUE_BACKEND;
      if (previous.prefix === undefined) delete process.env.NATS_QUEUE_PREFIX;
    }
  });
});
