import { vi } from 'vitest';

import { instrumentShutdownHooks } from './shutdown-hook-timing';

function fakeLogger() {
  return { log: vi.fn(), warn: vi.fn() };
}

class SlowWorkerHost {
  release!: () => void;
  onModuleDestroy(): Promise<void> {
    return new Promise((resolve) => {
      this.release = resolve;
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
    expect(instrumentShutdownHooks([host], logger, 2000)).toBe(1);

    const done = host.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(4000);
    expect(logger.warn).toHaveBeenCalledWith('SlowWorkerHost.onModuleDestroy still running after 2s');
    expect(logger.warn).toHaveBeenCalledWith('SlowWorkerHost.onModuleDestroy still running after 4s');

    host.release();
    await done;
    expect(logger.log).toHaveBeenCalledWith(
      expect.stringMatching(/^SlowWorkerHost\.onModuleDestroy returned after \d+ms$/),
    );
    await vi.advanceTimersByTimeAsync(10000);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('passes a synchronous hook through untouched and logs nothing', () => {
    const logger = fakeLogger();
    const host = new SyncHost();
    instrumentShutdownHooks([host], logger);
    expect(host.onApplicationShutdown()).toBeUndefined();
    expect(host.closed).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.log).not.toHaveBeenCalled();
  });

  it('propagates a rejected hook', async () => {
    const host = { onModuleDestroy: () => Promise.reject(new Error('boom')) };
    instrumentShutdownHooks([host], fakeLogger());
    await expect(host.onModuleDestroy()).rejects.toThrow('boom');
  });

  it('skips instances without hooks and never wraps twice', () => {
    const host = new SlowWorkerHost();
    expect(instrumentShutdownHooks([null, 1, {}, host], fakeLogger())).toBe(1);
    const wrappedOnce = host.onModuleDestroy;
    expect(instrumentShutdownHooks([host], fakeLogger())).toBe(0);
    expect(host.onModuleDestroy).toBe(wrappedOnce);
  });
});
