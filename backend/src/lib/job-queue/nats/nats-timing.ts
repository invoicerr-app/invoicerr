import { CronExpressionParser } from 'cron-parser';

export type BackoffOption = number | { type: string; delay?: number };

/**
 * Delay before the next attempt, with BullMQ's own formulas so a job behaves the same on either
 * backend: a number or `fixed` waits `delay`, `exponential` waits `delay * 2^(attemptsMade - 1)`,
 * where `attemptsMade` already counts the attempt that just failed.
 */
export function backoffDelayMs(backoff: BackoffOption | undefined, attemptsMade: number): number {
  if (backoff === undefined) return 0;
  if (typeof backoff === 'number') return Math.max(0, backoff);
  const delay = Math.max(0, backoff.delay ?? 0);
  if (backoff.type === 'exponential') return Math.round(2 ** Math.max(0, attemptsMade - 1) * delay);
  return delay;
}

export interface RepeatSpec {
  every?: number | null;
  pattern?: string | null;
  tz?: string | null;
}

/** Start of the repeat slot `now` falls in: the last `every` boundary, or the last cron firing at or before `now`. */
export function currentSlot(repeat: RepeatSpec, now: number): number {
  if (repeat.every) return Math.floor(now / repeat.every) * repeat.every;
  if (repeat.pattern) {
    const expression = CronExpressionParser.parse(repeat.pattern, {
      currentDate: new Date(now + 1),
      tz: repeat.tz ?? undefined,
    });
    return expression.prev().getTime();
  }
  throw new Error('A repeat needs "every" or "pattern".');
}

/** First firing strictly after `slot`. */
export function nextSlot(repeat: RepeatSpec, slot: number): number {
  if (repeat.every) return slot + repeat.every;
  if (repeat.pattern) {
    const expression = CronExpressionParser.parse(repeat.pattern, {
      currentDate: new Date(slot),
      tz: repeat.tz ?? undefined,
    });
    return expression.next().getTime();
  }
  throw new Error('A repeat needs "every" or "pattern".');
}
