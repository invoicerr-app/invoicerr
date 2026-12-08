import { Logger } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';

/** The Nest lifecycle hooks that run when the process receives a shutdown signal, in call order. */
export const SHUTDOWN_HOOKS = [
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
] as const;

/** A hook still running after this long is logged by name, then again every interval until it returns. */
export const SLOW_SHUTDOWN_HOOK_MS = 2000;

/**
 * A hook still running after this long is abandoned and the shutdown goes on without it. It must stay
 * below entrypoint.sh's BACKEND_STOP_TIMEOUT (10 s), or the process is SIGKILLed before the hooks
 * that come after it (Redis connections, queues) ever run. The usual case is `@nestjs/bullmq`'s
 * `BullExplorer.onModuleDestroy`, whose `worker.close()` waits for every job in flight: a job cut
 * short this way keeps its lock until it expires, then BullMQ's stalled-job check runs it again.
 */
export const SHUTDOWN_HOOK_LIMIT_MS = 7000;

export interface ShutdownHookTimingOptions {
  logger?: Pick<Logger, 'log' | 'warn'>;
  slowMs?: number;
  limitMs?: number;
}

/** `SHUTDOWN_HOOK_TIMEOUT_MS` when it is a positive integer, the default otherwise. */
export function shutdownHookLimitFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.SHUTDOWN_HOOK_TIMEOUT_MS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : SHUTDOWN_HOOK_LIMIT_MS;
}

type HookName = (typeof SHUTDOWN_HOOKS)[number];

const WRAPPED = Symbol('shutdownHookTiming');

/**
 * Wraps every shutdown hook of the given instances so a stop that hangs says which hook is holding
 * it ("BullExplorer.onModuleDestroy still running after 4s") and cannot hold it past `limitMs`.
 * Without it the container only logged that the backend was killed, with no clue where the time
 * went, and every later hook was skipped. A hook that settles in time keeps its own result and
 * errors; only instances with a hook method are touched, and each one once.
 */
export function instrumentShutdownHooks(
  instances: Iterable<unknown>,
  options: ShutdownHookTimingOptions = {},
): number {
  const settings = {
    logger: options.logger ?? new Logger('Shutdown'),
    slowMs: options.slowMs ?? SLOW_SHUTDOWN_HOOK_MS,
    limitMs: options.limitMs ?? SHUTDOWN_HOOK_LIMIT_MS,
  };
  let wrapped = 0;
  for (const instance of instances) {
    if (!instance || typeof instance !== 'object') continue;
    const target = instance as Record<string | symbol, unknown>;
    if (target[WRAPPED]) continue;
    let touched = false;
    for (const hook of SHUTDOWN_HOOKS) {
      const original = target[hook];
      if (typeof original !== 'function') continue;
      target[hook] = timedHook(original as (...args: unknown[]) => unknown, instance, hook, settings);
      touched = true;
    }
    if (touched) {
      Object.defineProperty(target, WRAPPED, { value: true });
      wrapped++;
    }
  }
  return wrapped;
}

function timedHook(
  original: (...args: unknown[]) => unknown,
  instance: object,
  hook: HookName,
  { logger, slowMs, limitMs }: Required<ShutdownHookTimingOptions>,
): (...args: unknown[]) => unknown {
  const label = `${instance.constructor?.name ?? 'anonymous'}.${hook}`;
  return function (this: unknown, ...args: unknown[]) {
    const result = original.apply(this, args);
    if (!result || typeof (result as Promise<unknown>).then !== 'function') return result;
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    let slow: ReturnType<typeof setInterval> | undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const settled = (result as Promise<unknown>).finally(() => {
      const elapsed = Date.now() - started;
      if (elapsed >= slowMs) logger.log(`${label} returned after ${elapsed}ms`);
    });
    const abandoned = new Promise<undefined>((resolve) => {
      slow = setInterval(() => logger.warn(`${label} still running after ${seconds()}s`), slowMs);
      limit = setTimeout(() => {
        logger.warn(`${label} abandoned after ${seconds()}s, shutdown goes on without it`);
        resolve(undefined);
      }, limitMs);
      // Neither timer is ever the reason the process stays alive.
      slow.unref?.();
      limit.unref?.();
    });
    // A rejection after the hook was abandoned has nobody left to catch it.
    settled.catch(() => undefined);
    return Promise.race([settled, abandoned]).finally(() => {
      clearInterval(slow);
      clearTimeout(limit);
    });
  };
}

/** Every provider, controller and injectable instance Nest will call shutdown hooks on. */
export function* shutdownHookInstances(modules: ModulesContainer): Iterable<unknown> {
  for (const module of modules.values()) {
    for (const wrappers of [module.providers, module.controllers, module.injectables]) {
      for (const wrapper of wrappers.values()) {
        if (wrapper.instance) yield wrapper.instance;
      }
    }
  }
}
