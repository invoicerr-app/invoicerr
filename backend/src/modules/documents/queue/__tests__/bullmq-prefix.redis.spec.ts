/**
 * BULLMQ_PREFIX against a real Redis: BullMQ accepts the documented cluster value `{bull-invoicerr}`,
 * writes every key of a queue under it (none under the default `bull:`), and a worker given the same
 * prefix consumes from those keys. Uses the same repeatable and delayed jobs whose Lua scripts failed
 * with CROSSSLOT on a cluster-mode Valkey under the default prefix.
 *
 * A fresh, uniquely-named queue, so `obliterate()` touches nothing another spec uses.
 *
 * Run standalone:
 *   DOCUMENTS_QUEUE_REDIS_TESTS=1 REDIS_URL=redis://localhost:6399/7 npx vitest run \
 *     src/modules/documents/queue/__tests__/bullmq-prefix.redis.spec.ts
 */
import { randomUUID } from 'node:crypto';

import { vi } from 'vitest';

import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';

import { bullmqQueueOptions, clusterHashTag, createLibRedisClient } from '@/lib/redis-connection';
import { redisDescribe } from '@/test/redis-gate';

const describeWithRedis = redisDescribe('DOCUMENTS_QUEUE_REDIS_TESTS');

const CLUSTER_PREFIX = '{bull-invoicerr}';

async function keysMatching(client: Redis, pattern: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [next, batch] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 500);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}

describeWithRedis('BULLMQ_PREFIX - real Redis', () => {
  vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

  const savedPrefix = process.env.BULLMQ_PREFIX;
  let client: Redis;

  beforeAll(() => {
    client = createLibRedisClient();
  });

  afterAll(async () => {
    if (savedPrefix === undefined) delete process.env.BULLMQ_PREFIX;
    else process.env.BULLMQ_PREFIX = savedPrefix;
    await client.quit();
  });

  it('keeps every queue key under {bull-invoicerr} and a worker on it consumes', async () => {
    process.env.BULLMQ_PREFIX = CLUSTER_PREFIX;
    const options = bullmqQueueOptions();
    expect(options.prefix).toBe(CLUSTER_PREFIX);

    const queueName = `prefix-proof-${randomUUID()}`;
    const queue = new Queue(queueName, options);
    let worker: Worker | undefined;

    try {
      await queue.waitUntilReady();
      await queue.add('sweep', {}, { jobId: 'sweep-singleton', repeat: { every: 60_000 } });
      await queue.add('later', {}, { delay: 60_000 });

      const processed: string[] = [];
      worker = new Worker(
        queueName,
        async (job) => {
          processed.push(job.name);
        },
        options,
      );
      await worker.waitUntilReady();
      await queue.add('now', {});

      const deadline = Date.now() + 15_000;
      while (!processed.includes('now')) {
        if (Date.now() > deadline) throw new Error(`no job consumed (got ${processed.join(', ')})`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      const keys = await keysMatching(client, `${CLUSTER_PREFIX}:${queueName}:*`);
      expect(keys.length).toBeGreaterThan(0);
      expect(new Set(keys.map(clusterHashTag))).toEqual(new Set(['bull-invoicerr']));
      expect(await keysMatching(client, `bull:${queueName}:*`)).toEqual([]);
    } finally {
      await worker?.close();
      await queue.obliterate({ force: true }).catch(() => undefined);
      await queue.close();
    }
  });
});
