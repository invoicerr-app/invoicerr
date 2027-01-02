import { describe, expect, it } from 'vitest';
import { declaredPatternProblem, MAX_DECLARED_LENGTH, parseNumberFromPattern } from './declare-last-number';

const date = new Date('2024-06-01');

describe('parseNumberFromPattern - accepted shapes', () => {
  it('reads the number back from an ordinary pattern', () => {
    expect(parseNumberFromPattern('FA-{year}-{number:4}', date, 'FA-2024-0142')).toBe(142);
    expect(declaredPatternProblem('FA-{year}-{number:20}')).toBeUndefined();
  });

  it.each([
    ['a second "{number}" token', '{number}{number}', '12'],
    ['a padding above the maximum', '{number:21}', '1'],
    ['a pattern above the maximum length', `${'{year}'.repeat(11)}{number}`, `${'2024'.repeat(11)}1`],
    ['a number above the maximum length', '{number}', '1'.repeat(MAX_DECLARED_LENGTH + 1)],
  ])('refuses %s', (_label, pattern, rendered) => {
    expect(parseNumberFromPattern(pattern, date, rendered)).toBeUndefined();
  });
});
