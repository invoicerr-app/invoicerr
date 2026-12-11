import {
  bullmqPrefix,
  bullmqQueueOptions,
  clusterHashTag,
  DEFAULT_BULLMQ_PREFIX,
  describeRedisTarget,
} from './redis-connection';

/**
 * `describeRedisTarget()` is the one string this process writes about its Redis connection, and it
 * goes straight to stdout on every boot (`redis-required.guard.ts`'s success line) and into an
 * exception message on every failed one. The assertion that matters is that the password never
 * appears in it — written as "does not contain", never as an expected literal, so the test cannot be
 * satisfied by a line that leaks a different secret.
 */
const SECRET = 'not-a-real-password';

describe('describeRedisTarget — what the boot log is allowed to say', () => {
  const saved = {
    url: process.env.REDIS_URL,
    host: process.env.REDIS_HOST,
    port: process.env.REDIS_PORT,
  };

  beforeEach(() => {
    delete process.env.REDIS_URL;
    delete process.env.REDIS_HOST;
    delete process.env.REDIS_PORT;
  });

  afterEach(() => {
    for (const [name, value] of [
      ['REDIS_URL', saved.url],
      ['REDIS_HOST', saved.host],
      ['REDIS_PORT', saved.port],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('never puts the REDIS_URL password in the line it returns', () => {
    process.env.REDIS_URL = `redis://:${SECRET}@redis.internal:6379`;
    expect(describeRedisTarget()).not.toContain(SECRET);
  });

  it('still names the host and port — the operator has to know where it tried', () => {
    process.env.REDIS_URL = `redis://:${SECRET}@redis.internal:6379/2`;
    const target = describeRedisTarget();
    expect(target).toContain('redis.internal');
    expect(target).toContain('6379');
    expect(target).toContain('/2');
  });

  it('keeps the ACL username, which is regularly the thing that is misconfigured', () => {
    process.env.REDIS_URL = `rediss://queue-user:${SECRET}@redis.example:6380`;
    const target = describeRedisTarget();
    expect(target).toContain('queue-user');
    expect(target).not.toContain(SECRET);
  });

  it('describes the host/port branch unchanged — REDIS_PASSWORD was never part of this string', () => {
    process.env.REDIS_HOST = 'redis';
    process.env.REDIS_PORT = '6380';
    expect(describeRedisTarget()).toBe('redis:6380');
  });

  it('falls back to localhost:6379 with nothing configured at all', () => {
    expect(describeRedisTarget()).toBe('localhost:6379');
  });
});

describe('clusterHashTag - the part of a key Redis Cluster hashes', () => {
  it('returns the content of the first pair of braces', () => {
    expect(clusterHashTag('{bull-invoicerr}:document-action:repeat')).toBe('bull-invoicerr');
  });

  it('gives every key of one queue the same tag, so a multi-key EVAL stays on one slot', () => {
    const suffixes = ['repeat', 'delayed', 'wait', 'meta', 'events'];
    const tags = suffixes.map((suffix) => clusterHashTag(`{bull-invoicerr}:document-action:${suffix}`));
    expect(new Set(tags)).toEqual(new Set(['bull-invoicerr']));
  });

  it('ignores braces after the first closing one', () => {
    expect(clusterHashTag('{a}{b}')).toBe('a');
  });

  it('has no tag without braces, which is why the default prefix fails on a cluster', () => {
    expect(clusterHashTag('bull:document-action:repeat')).toBeNull();
  });

  it('has no tag for empty or unclosed braces', () => {
    expect(clusterHashTag('{}bull')).toBeNull();
    expect(clusterHashTag('{bull')).toBeNull();
  });
});

describe('bullmqPrefix / bullmqQueueOptions - BULLMQ_PREFIX', () => {
  const saved = {
    prefix: process.env.BULLMQ_PREFIX,
    url: process.env.REDIS_URL,
    host: process.env.REDIS_HOST,
    port: process.env.REDIS_PORT,
  };

  beforeEach(() => {
    delete process.env.BULLMQ_PREFIX;
    delete process.env.REDIS_URL;
    delete process.env.REDIS_HOST;
    delete process.env.REDIS_PORT;
  });

  afterEach(() => {
    for (const [name, value] of [
      ['BULLMQ_PREFIX', saved.prefix],
      ['REDIS_URL', saved.url],
      ['REDIS_HOST', saved.host],
      ['REDIS_PORT', saved.port],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("keeps BullMQ's own default when unset, so existing queues are found again", () => {
    expect(DEFAULT_BULLMQ_PREFIX).toBe('bull');
    expect(bullmqPrefix()).toBe('bull');
  });

  it('treats an empty or blank value as unset', () => {
    process.env.BULLMQ_PREFIX = '   ';
    expect(bullmqPrefix()).toBe('bull');
  });

  it('accepts the documented cluster value and keeps it as typed', () => {
    process.env.BULLMQ_PREFIX = '{bull-invoicerr}';
    expect(bullmqPrefix()).toBe('{bull-invoicerr}');
    expect(clusterHashTag(`${bullmqPrefix()}:company-transfer:delayed`)).toBe('bull-invoicerr');
  });

  it('accepts a plain prefix without braces', () => {
    process.env.BULLMQ_PREFIX = 'invoicerr';
    expect(bullmqPrefix()).toBe('invoicerr');
  });

  it('refuses braces that do not form a hash tag', () => {
    for (const value of ['{}', '{bull-invoicerr', 'bull-invoicerr}', '{}bull']) {
      process.env.BULLMQ_PREFIX = value;
      expect(() => bullmqPrefix()).toThrow(/hash tag/);
    }
  });

  it('pairs the prefix with the same connection the rest of the backend uses', () => {
    process.env.BULLMQ_PREFIX = '{bull-invoicerr}';
    process.env.REDIS_URL = 'redis://valkey.internal:6379';
    expect(bullmqQueueOptions()).toEqual({
      connection: { url: 'redis://valkey.internal:6379' },
      prefix: '{bull-invoicerr}',
    });
  });

  it('uses the default prefix with the host/port connection', () => {
    process.env.REDIS_HOST = 'redis';
    process.env.REDIS_PORT = '6380';
    expect(bullmqQueueOptions()).toEqual({ connection: { host: 'redis', port: 6380 }, prefix: 'bull' });
  });
});
