import { describe, expect, it } from 'vitest';

import {
  endedPeriodKeys,
  InvalidPeriodKeyError,
  periodBounds,
  periodDueDate,
  periodKeyOf,
} from './period-calendar';

describe('periodKeyOf', () => {
  it('names the month, quarter and year a day falls in', () => {
    expect(periodKeyOf('month', '2026-03-31')).toBe('2026-03');
    expect(periodKeyOf('quarter', '2026-03-31')).toBe('2026-Q1');
    expect(periodKeyOf('quarter', '2026-04-01')).toBe('2026-Q2');
    expect(periodKeyOf('year', '2026-12-31')).toBe('2026');
  });

  it('refuses a day that is not a calendar date', () => {
    expect(() => periodKeyOf('month', '2026-02-30')).toThrow(InvalidPeriodKeyError);
  });
});

describe('periodBounds', () => {
  it('gives first and last day, leap February included', () => {
    expect(periodBounds('month', '2028-02')).toEqual({
      key: '2028-02',
      start: '2028-02-01',
      end: '2028-02-29',
    });
    expect(periodBounds('month', '2026-02').end).toBe('2026-02-28');
    expect(periodBounds('month', '2026-12').end).toBe('2026-12-31');
  });

  it('covers a quarter and a year', () => {
    expect(periodBounds('quarter', '2026-Q4')).toEqual({
      key: '2026-Q4',
      start: '2026-10-01',
      end: '2026-12-31',
    });
    expect(periodBounds('year', '2026')).toEqual({ key: '2026', start: '2026-01-01', end: '2026-12-31' });
  });

  it('refuses a key of another period kind or a malformed one', () => {
    expect(() => periodBounds('month', '2026-Q1')).toThrow(InvalidPeriodKeyError);
    expect(() => periodBounds('month', '2026-13')).toThrow(InvalidPeriodKeyError);
    expect(() => periodBounds('quarter', '2026-Q5')).toThrow(InvalidPeriodKeyError);
    expect(() => periodBounds('year', '26')).toThrow(InvalidPeriodKeyError);
  });
});

describe('endedPeriodKeys', () => {
  it('lists the periods before the current one, most recent first, across a year end', () => {
    expect(endedPeriodKeys('month', '2027-01-15', 3)).toEqual(['2026-12', '2026-11', '2026-10']);
    expect(endedPeriodKeys('quarter', '2026-05-01', 3)).toEqual(['2026-Q1', '2025-Q4', '2025-Q3']);
    expect(endedPeriodKeys('year', '2026-06-01', 2)).toEqual(['2025', '2024']);
  });
});

describe('periodDueDate', () => {
  it('counts a day of a later month from the last day of the period', () => {
    const due = { monthsAfterPeriodEnd: 1, dayOfMonth: 25 };
    expect(periodDueDate('2026-03-31', due)).toBe('2026-04-25');
    expect(periodDueDate('2026-12-31', due)).toBe('2027-01-25');
    expect(periodDueDate('2026-03-31', { monthsAfterPeriodEnd: 0, dayOfMonth: 10 })).toBe('2026-03-10');
  });
});
