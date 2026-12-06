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

type HookName = (typeof SHUTDOWN_HOOKS)[number];
type Log = Pick<Logger, 'log' | 'warn'>;

const WRAPPED = Symbol('shutdownHookTiming');

/**
 * Wraps every shutdown hook of the given instances so a stop that hangs says which hook is holding
 * it ("BullExplorer.onModuleDestroy still running after 4s"). Without it the container only logs
 * that the backend was killed, with no clue where the time went. The hook's own result and errors
 * are passed through unchanged; only instances with a hook method are touched, and each one once.
 */
export function instrumentShutdownHooks(
  instances: Iterable<unknown>,
  logger: Log = new Logger('Shutdown'),
  slowMs = SLOW_SHUTDOWN_HOOK_MS,
): number {
  let wrapped = 0;
  for (const instance of instances) {
    if (!instance || typeof instance !== 'object') continue;
    const target = instance as Record<string | symbol, unknown>;
    if (target[WRAPPED]) continue;
    let touched = false;
    for (const hook of SHUTDOWN_HOOKS) {
      const original = target[hook];
      if (typeof original !== 'function') continue;
      target[hook] = timedHook(original as (...args: unknown[]) => unknown, instance, hook, logger, slowMs);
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
  logger: Log,
  slowMs: number,
): (...args: unknown[]) => unknown {
  const label = `${instance.constructor?.name ?? 'anonymous'}.${hook}`;
  return function (this: unknown, ...args: unknown[]) {
    const result = original.apply(this, args);
    if (!result || typeof (result as Promise<unknown>).then !== 'function') return result;
    const started = Date.now();
    const timer = setInterval(() => {
      logger.warn(`${label} still running after ${Math.round((Date.now() - started) / 1000)}s`);
    }, slowMs);
    // Never the reason the process stays alive.
    timer.unref?.();
    return (result as Promise<unknown>).finally(() => {
      clearInterval(timer);
      const elapsed = Date.now() - started;
      if (elapsed >= slowMs) logger.log(`${label} returned after ${elapsed}ms`);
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
