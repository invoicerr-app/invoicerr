import { parseVersion } from '@/lib/semver-lite';

import { isInVersionRange } from './version-range';

const inRange = (version: string, range: string) => isInVersionRange(parseVersion(version)!, range);

describe('isInVersionRange', () => {
  const range = '>= 26.12.0-beta.4, <= 26.12.0-beta.5';

  it.each(['26.12.0-beta.4', 'v26.12.0-beta.5'])('%s is affected', (version) => {
    expect(inRange(version, range)).toBe(true);
  });

  it.each(['26.12.0-beta.3', '26.12.0-beta.6', '26.12.0', '27.1.0'])('%s is not affected', (version) => {
    expect(inRange(version, range)).toBe(false);
  });

  it('orders a pre-release before its release', () => {
    expect(inRange('26.12.0-beta.9', '< 26.12.0')).toBe(true);
    expect(inRange('26.12.0', '< 26.12.0')).toBe(false);
  });

  it('reads the lettered 1.x tags used as bounds', () => {
    expect(inRange('26.12.0-beta.3', '>= 1.4.6a, <= 26.12.0-beta.3')).toBe(true);
    expect(inRange('26.12.0', '<= 1.4.6b')).toBe(false);
  });

  it.each(['', 'all versions', '>= next', '~> 26.12', '>= 26.12.0,'])('matches nothing on %j', (bad) => {
    expect(inRange('26.12.0', bad)).toBe(false);
  });
});
