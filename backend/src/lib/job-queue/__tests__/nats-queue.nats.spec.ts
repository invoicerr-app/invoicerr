import { nanos } from '@nats-io/transport-node';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { JobQueueModule } from '../job-queue.module';
import { NatsJobBroker } from '../nats/nats-broker';
import type { NatsJob } from '../nats/nats-job';
import { consumerName, jobsBucketName, streamName } from '../nats/nats-names';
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
      const repeatOpts = { jobId: 'sweep-id', repeat: { every: 60_000 }, attempts: 1 };
      await queue.add('sweep', {}, repeatOpts);
      await other.queue('repeat').add('sweep', {}, repeatOpts);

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

  it('rolls an add back when its message cannot be published, so the id can be added again', async () => {
    const queue = broker.queue('atomic');
    const events = await startWorker(queue, async () => 'done');
    const publish = vi.spyOn(queue, 'publish').mockRejectedValueOnce(new Error('NATS down'));
    try {
      await expect(queue.add('run', {}, { jobId: 'atomic-1' })).rejects.toThrow('NATS down');
    } finally {
      publish.mockRestore();
    }

    await queue.add('run', {}, { jobId: 'atomic-1' });
    await waitFor(() => events.find(([event]) => event === 'completed'), 10_000);
    expect(await (await queue.getJob('atomic-1'))?.getState()).toBe('completed');
  });

  it('keeps a delayed job from holding the only global slot', async () => {
    const queue = broker.queue('delayed-slot');
    await queue.setGlobalConcurrency(1);
    const ran: string[] = [];
    await startWorker(queue, async (job) => void ran.push(job.id));

    await queue.add('run', {}, { jobId: 'later', delay: 60_000 });
    await queue.add('run', {}, { jobId: 'now' });
    await waitFor(() => (ran.includes('now') ? true : undefined), 10_000);

    expect(ran).toEqual(['now']);
    expect(await (await queue.getJob('later'))?.getState()).toBe('delayed');
  });

  it('runs a job delayed past a scheduler tick once it is due', async () => {
    const queue = broker.queue('long-delay');
    const ran: number[] = [];
    await startWorker(queue, async () => void ran.push(Date.now()));

    const addedAt = Date.now();
    await queue.add('run', {}, { delay: 6_000 });
    await waitFor(() => ran[0], 25_000);

    expect(ran[0] - addedAt).toBeGreaterThanOrEqual(5_900);
  });

  it('applies count retention per queue and terminal state, keeping the most recent', async () => {
    const queue = broker.queue('retention');
    for (let i = 0; i < 60; i++) {
      await queue.writeRecord({
        id: `failed-${i}`,
        name: 'run',
        data: {},
        opts: { removeOnFail: { count: 50 } },
        state: 'failed',
        attemptsMade: 1,
        timestamp: i,
        finishedOn: 1_000 + i,
      });
    }

    await broker.scheduler.sweepRetention(Date.now());

    const kept: number[] = [];
    for (let i = 0; i < 60; i++) if (await queue.readRecord(`failed-${i}`)) kept.push(i);
    expect(kept).toHaveLength(50);
    expect(kept[0]).toBe(10);
  });

  it('applies age retention to finished jobs only', async () => {
    const queue = broker.queue('retention-age');
    const now = Date.now();
    const opts = { removeOnComplete: { age: 60 } };
    const base = { name: 'run', data: {}, opts, attemptsMade: 0, timestamp: 0 };
    await queue.writeRecord({ ...base, id: 'old', state: 'completed', finishedOn: now - 120_000 });
    await queue.writeRecord({ ...base, id: 'recent', state: 'completed', finishedOn: now - 1_000 });
    await queue.writeRecord({ ...base, id: 'waiting', state: 'waiting' });

    await broker.scheduler.sweepRetention(now);

    expect(await queue.readRecord('old')).toBeUndefined();
    expect(await queue.readRecord('recent')).toBeDefined();
    expect(await queue.readRecord('waiting')).toBeDefined();
  });

  it('applies the configured replicas and ack wait, also to an existing consumer', async () => {
    const ackPrefix = `${prefix}ack`;
    const stream = streamName(ackPrefix, 'acked');
    const settings = { ...readNatsSettings(), prefix: ackPrefix };
    const tuned = await NatsJobBroker.connect({ ...settings, ackWaitMs: 15_000 });
    try {
      await tuned.ensureQueue('acked');
      const streamInfo = await tuned.manager.streams.info(stream);
      expect(streamInfo.config.num_replicas).toBe(1);
      const bucket = await tuned.manager.streams.info(`KV_${jobsBucketName(ackPrefix)}`);
      expect(bucket.config.num_replicas).toBe(1);
      const consumer = await tuned.manager.consumers.info(stream, consumerName('acked'));
      expect(consumer.config.ack_wait).toBe(nanos(15_000));
    } finally {
      await tuned.onApplicationShutdown();
    }

    const retuned = await NatsJobBroker.connect({ ...settings, ackWaitMs: 20_000 });
    try {
      await retuned.ensureQueue('acked');
      const consumer = await retuned.manager.consumers.info(stream, consumerName('acked'));
      expect(consumer.config.ack_wait).toBe(nanos(20_000));
    } finally {
      await retuned.onApplicationShutdown();
    }
  });

  it('fires a repeat slot whose job creation failed on the next tick', async () => {
    const queue = broker.queue('repeat-retry');
    broker.scheduler.stop();
    try {
      await queue.add('sweep', {}, { jobId: 'retry-id', repeat: { every: 60_000 } });
      const [scheduler] = await queue.getJobSchedulers();
      const later = scheduler.next + 1;
      const createJob = vi.spyOn(queue, 'createJob').mockRejectedValueOnce(new Error('NATS down'));
      try {
        await broker.scheduler.tick(later);
      } finally {
        createJob.mockRestore();
      }

      expect(await broker.scheduler.tick(later)).toBe(1);
      expect(await queue.getJob(`repeat:${scheduler.key}:${scheduler.next}`)).toBeDefined();
      await queue.removeJobScheduler(scheduler.key);
    } finally {
      broker.scheduler.start();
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
  it('starts consuming only after every onModuleInit hook, processors included', async () => {
    const bootPrefix = `${prefix}boot`;
    const seeder = await NatsJobBroker.connect({ ...readNatsSettings(), prefix: bootPrefix });
    try {
      await seeder.queue('boot-order').add('run', {});
    } finally {
      await seeder.onApplicationShutdown();
    }
    const previous = { backend: process.env.JOB_QUEUE_BACKEND, prefix: process.env.NATS_QUEUE_PREFIX };
    process.env.JOB_QUEUE_BACKEND = 'nats';
    process.env.NATS_QUEUE_PREFIX = bootPrefix;
    const readyWhenRun: boolean[] = [];

    @Processor('boot-order')
    class WarmedProcessor extends WorkerHost {
      private ready = false;

      async onModuleInit(): Promise<void> {
        await new Promise((resolve) => setTimeout(resolve, 500));
        this.ready = true;
      }

      async process(): Promise<void> {
        readyWhenRun.push(this.ready);
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [JobQueueModule.forRoot(), JobQueueModule.registerQueue({ name: 'boot-order' })],
      providers: [WarmedProcessor],
    }).compile();
    await moduleRef.init();
    try {
      await waitFor(() => (readyWhenRun.length === 1 ? true : undefined));
      expect(readyWhenRun).toEqual([true]);
    } finally {
      await moduleRef.close();
      process.env.JOB_QUEUE_BACKEND = previous.backend;
      process.env.NATS_QUEUE_PREFIX = previous.prefix;
      if (previous.backend === undefined) delete process.env.JOB_QUEUE_BACKEND;
      if (previous.prefix === undefined) delete process.env.NATS_QUEUE_PREFIX;
    }
  });
});
