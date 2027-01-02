/**
 * Matches an installed version against the `vulnerable_version_range` of a GitHub security advisory,
 * e.g. `>= 26.12.0-beta.4, <= 26.12.0-beta.5`. Comma-separated constraints all have to hold.
 * Anything this cannot read matches nothing: an instance is never declared vulnerable on a guess.
 */
import { type ParsedVersion, compareVersions, parseVersion } from '@/lib/semver-lite';

const CONSTRAINT_RE = /^(>=|<=|>|<|=)?\s*(\S+)$/;

/** This repository's 1.x tags carry a letter (`1.4.6a`) and appear as bounds in published ranges.
 *  The letter is dropped: no 1.x build runs this code, so a bound only has to sort below 2.0.0. */
const LETTERED_TAG_RE = /^(v?\d+\.\d+\.\d+)[a-z]$/;

function parseBound(input: string): ParsedVersion | null {
  return parseVersion(LETTERED_TAG_RE.exec(input)?.[1] ?? input);
}

function satisfies(version: ParsedVersion, constraint: string): boolean {
  const match = CONSTRAINT_RE.exec(constraint.trim());
  if (!match) return false;
  const [, operator = '=', rawBound] = match;
  const bound = parseBound(rawBound);
  if (!bound) return false;
  const order = compareVersions(version, bound);
  switch (operator) {
    case '>=':
      return order >= 0;
    case '<=':
      return order <= 0;
    case '>':
      return order > 0;
    case '<':
      return order < 0;
    default:
      return order === 0;
  }
}

export function isInVersionRange(version: ParsedVersion, range: string): boolean {
  return range.split(',').every((constraint) => satisfies(version, constraint));
}
