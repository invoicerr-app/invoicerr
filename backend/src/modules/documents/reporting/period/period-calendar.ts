/**
 * The calendar of a period declaration: which period a day falls in, where a period starts and ends,
 * which periods have ended, and when one is due. Periods are identified by a key (`2026-03` for a
 * month, `2026-Q1` for a quarter, `2026` for a year) and counted on plain `YYYY-MM-DD` days in UTC, so
 * a server's time zone never moves a document into another period. It reads no clock and no database.
 */
import { isDateOnly } from '../date-only';
import { ObligationAggregation, ObligationPeriod } from '../obligation-v2';

export class InvalidPeriodKeyError extends Error {}

export interface PeriodBounds {
  key: string;
  /** First day, inclusive. */
  start: string;
  /** Last day, inclusive. */
  end: string;
}

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;
const QUARTER_KEY = /^(\d{4})-Q([1-4])$/;
const YEAR_KEY = /^(\d{4})$/;

const pad = (value: number): string => String(value).padStart(2, '0');

function dayString(year: number, monthIndex: number, day: number): string {
  return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
}

/** The number of the period since year 0, so that "the previous period" is a subtraction. */
function ordinalOf(kind: ObligationPeriod, key: string): number {
  const month = MONTH_KEY.exec(key);
  if (kind === 'month' && month) return Number(month[1]) * 12 + Number(month[2]) - 1;
  const quarter = QUARTER_KEY.exec(key);
  if (kind === 'quarter' && quarter) return Number(quarter[1]) * 4 + Number(quarter[2]) - 1;
  const year = YEAR_KEY.exec(key);
  if (kind === 'year' && year) return Number(year[1]);
  throw new InvalidPeriodKeyError(`"${key}" is not a valid ${kind} period key.`);
}

function keyOfOrdinal(kind: ObligationPeriod, ordinal: number): string {
  if (kind === 'month') return `${Math.floor(ordinal / 12)}-${pad((ordinal % 12) + 1)}`;
  if (kind === 'quarter') return `${Math.floor(ordinal / 4)}-Q${(ordinal % 4) + 1}`;
  return String(ordinal);
}

/** The key of the period a `YYYY-MM-DD` day falls in. */
export function periodKeyOf(kind: ObligationPeriod, day: string): string {
  if (!isDateOnly(day))
    throw new InvalidPeriodKeyError(`"${day}" is not a calendar date in the YYYY-MM-DD form.`);
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  if (kind === 'month') return `${year}-${pad(month)}`;
  if (kind === 'quarter') return `${year}-Q${Math.ceil(month / 3)}`;
  return String(year);
}

/** First and last day of a period. */
export function periodBounds(kind: ObligationPeriod, key: string): PeriodBounds {
  const ordinal = ordinalOf(kind, key);
  if (kind === 'month') {
    const year = Math.floor(ordinal / 12);
    const monthIndex = ordinal % 12;
    return { key, start: dayString(year, monthIndex, 1), end: dayString(year, monthIndex + 1, 0) };
  }
  if (kind === 'quarter') {
    const year = Math.floor(ordinal / 4);
    const firstMonth = (ordinal % 4) * 3;
    return { key, start: dayString(year, firstMonth, 1), end: dayString(year, firstMonth + 3, 0) };
  }
  return { key, start: dayString(ordinal, 0, 1), end: dayString(ordinal, 12, 0) };
}

/** The keys of the `count` most recent periods that ended before `today`, most recent first. */
export function endedPeriodKeys(kind: ObligationPeriod, today: string, count: number): string[] {
  const current = ordinalOf(kind, periodKeyOf(kind, today));
  return Array.from({ length: count }, (_, index) => keyOfOrdinal(kind, current - 1 - index));
}

/** The last day a period's declaration can be filed, inclusive. */
export function periodDueDate(periodEnd: string, due: ObligationAggregation['due']): string {
  const year = Number(periodEnd.slice(0, 4));
  const monthIndex = Number(periodEnd.slice(5, 7)) - 1;
  return dayString(year, monthIndex + due.monthsAfterPeriodEnd, due.dayOfMonth);
}
