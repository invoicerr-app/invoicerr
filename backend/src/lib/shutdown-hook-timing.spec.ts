import { vi } from 'vitest';

import {
  instrumentShutdownHooks,
  SHUTDOWN_HOOK_LIMIT_MS,
  shutdownHookLimitFromEnv,
} from './shutdown-hook-timing';

function fakeLogger() {
  return { log: vi.fn(), warn: vi.fn() };
}

class SlowWorkerHost {
  release!: () => void;
  onModuleDestroy(): Promise<string> {
    return new Promise((resolve) => {
      this.release = () => resolve('closed');
    });
  }
}

class SyncHost {
  closed = false;
  onApplicationShutdown(): void {
    this.closed = true;
  }
}

describe('instrumentShutdownHooks', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('names a hook that is still running, then logs when it returns', async () => {
    const logger = fakeLogger();
    const host = new SlowWorkerHost();
    expect(instrumentShutdownHooks([host], { logger, slowMs: 2000, limitMs: 60000 })).toBe(1);

    const done = host.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(4000);
    expect(logger.warn).toHaveBeenCalledWith('SlowWorkerHost.onModuleDestroy still running after 2s');
    expect(logger.warn).toHaveBeenCalledWith('SlowWorkerHost.onModuleDestroy still running after 4s');

    host.release();
    await expect(done).resolves.toBe('closed');
    expect(logger.log).toHaveBeenCalledWith(
      expect.stringMatching(/^SlowWorkerHost\.onModuleDestroy returned after \d+ms$/),
    );
    await vi.advanceTimersByTimeAsync(10000);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('abandons a hook that outlives the limit so the shutdown goes on', async () => {
    const logger = fakeLogger();
    const host = new SlowWorkerHost();
    instrumentShutdownHooks([host], { logger, slowMs: 2000, limitMs: 7000 });

    let settled = false;
    const done = host.onModuleDestroy().then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(6999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(logger.warn).toHaveBeenCalledWith(
      'SlowWorkerHost.onModuleDestroy abandoned after 7s, shutdown goes on without it',
    );
    await vi.advanceTimersByTimeAsync(10000);
    expect(logger.warn).toHaveBeenCalledTimes(4);
  });

  it('passes a synchronous hook through untouched and logs nothing', () => {
    const logger = fakeLogger();
    const host = new SyncHost();
    instrumentShutdownHooks([host], { logger });
    expect(host.onApplicationShutdown()).toBeUndefined();
    expect(host.closed).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.log).not.toHaveBeenCalled();
  });

  it('propagates a hook that rejects in time', async () => {
    const host = { onModuleDestroy: () => Promise.reject(new Error('boom')) };
    instrumentShutdownHooks([host], { logger: fakeLogger() });
    await expect(host.onModuleDestroy()).rejects.toThrow('boom');
  });

  it('skips instances without hooks and never wraps twice', () => {
    const host = new SlowWorkerHost();
    expect(instrumentShutdownHooks([null, 1, {}, host], { logger: fakeLogger() })).toBe(1);
    const wrappedOnce = host.onModuleDestroy;
    expect(instrumentShutdownHooks([host], { logger: fakeLogger() })).toBe(0);
    expect(host.onModuleDestroy).toBe(wrappedOnce);
  });
});

describe('shutdownHookLimitFromEnv', () => {
  it('reads a positive integer and falls back otherwise', () => {
    expect(shutdownHookLimitFromEnv({ SHUTDOWN_HOOK_TIMEOUT_MS: '3000' })).toBe(3000);
    expect(shutdownHookLimitFromEnv({})).toBe(SHUTDOWN_HOOK_LIMIT_MS);
    expect(shutdownHookLimitFromEnv({ SHUTDOWN_HOOK_TIMEOUT_MS: '0' })).toBe(SHUTDOWN_HOOK_LIMIT_MS);
    expect(shutdownHookLimitFromEnv({ SHUTDOWN_HOOK_TIMEOUT_MS: 'abc' })).toBe(SHUTDOWN_HOOK_LIMIT_MS);
  });
});
