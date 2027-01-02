import { type Mock, vi } from 'vitest';

import { getInstalledVersion } from '@/lib/app-version';

import { ADVISORIES_PAGE_URL, type SecurityAdvisory } from './github-advisory-client';
import { SecurityAlertService } from './security-alert.service';
import { isUpdateCheckDisabled } from './update-check-flag';

vi.mock('@/lib/app-version');
vi.mock('./update-check-flag');

const installed = (version: string, fromBuildRef = true) =>
  (getInstalledVersion as Mock).mockReturnValue({ version, fromBuildRef });

function advisory(
  id: string,
  severity: SecurityAdvisory['severity'],
  range: string,
  patchedVersion: string | null,
): SecurityAdvisory {
  return { id, severity, url: `https://example.test/${id}`, affected: [{ range, patchedVersion }] };
}

const CRITICAL = advisory('GHSA-c', 'critical', '>= 2.0.0-alpha.1, <= 26.12.0-beta.3', '26.12.0-beta.4');
const MEDIUM = advisory('GHSA-m', 'medium', '>= 2.0.0-alpha.1, <= 26.12.0-beta.4', '26.12.0-beta.5');
const HIGH = advisory('GHSA-h', 'high', '>= 26.12.0-beta.4, <= 26.12.0-beta.5', '26.12.0-beta.6');
const ALL = [CRITICAL, MEDIUM, HIGH];

function serviceWith(fetchAdvisories: Mock) {
  return new SecurityAlertService({ fetchAdvisories });
}
const alertFor = (advisories: SecurityAdvisory[]) =>
  serviceWith(vi.fn().mockResolvedValue(advisories)).getAlert();

describe('SecurityAlertService', () => {
  beforeEach(() => {
    vi.useFakeTimers().setSystemTime(new Date('2027-01-02T12:00:00.000Z'));
    (isUpdateCheckDisabled as Mock).mockReturnValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('names the one advisory covering the installed version', async () => {
    installed('v26.12.0-beta.5');
    await expect(alertFor(ALL)).resolves.toEqual({
      severity: 'high',
      advisoryIds: ['GHSA-h'],
      advisoryUrl: 'https://example.test/GHSA-h',
      fixedVersion: '26.12.0-beta.6',
    });
  });

  it('takes the highest severity and a fix that no other advisory covers', async () => {
    installed('26.12.0-beta.3');
    await expect(alertFor(ALL)).resolves.toEqual({
      severity: 'critical',
      advisoryIds: ['GHSA-c', 'GHSA-m'],
      advisoryUrl: ADVISORIES_PAGE_URL,
      fixedVersion: '26.12.0-beta.6',
    });
  });

  it('announces no fix while one advisory has none', async () => {
    installed('26.12.0-beta.3');
    const alert = await alertFor([CRITICAL, advisory('GHSA-open', 'low', '>= 2.0.0-alpha.1', null)]);
    expect(alert?.fixedVersion).toBeNull();
  });

  it.each(['>= 26.12.0', '26.12.0-beta.6, 27.0.0'])('names no fix it cannot read: %j', async (patched) => {
    installed('26.12.0-beta.3');
    const alert = await alertFor([advisory('GHSA-odd', 'low', '<= 26.12.0-beta.3', patched)]);
    expect(alert?.fixedVersion).toBeNull();
  });

  it('says nothing about a fixed version', async () => {
    installed('26.12.0-beta.6');
    await expect(alertFor(ALL)).resolves.toBeNull();
  });

  it.each([
    ['a branch build', 'dev', true],
    ['an image tag', 'dev-20270102-abc1234', true],
    ['the package.json fallback', '26.12.0-beta.3', false],
    ['an unknown version', 'unknown', false],
  ])('asks GitHub nothing on %s', async (_label, version, fromBuildRef) => {
    installed(version, fromBuildRef);
    const fetchAdvisories = vi.fn();
    await expect(serviceWith(fetchAdvisories).getAlert()).resolves.toBeNull();
    expect(fetchAdvisories).not.toHaveBeenCalled();
  });

  it('makes no call under DISABLE_UPDATE_CHECK', async () => {
    installed('26.12.0-beta.3');
    (isUpdateCheckDisabled as Mock).mockReturnValue(true);
    const fetchAdvisories = vi.fn();
    await expect(serviceWith(fetchAdvisories).getAlert()).resolves.toBeNull();
    expect(fetchAdvisories).not.toHaveBeenCalled();
  });

  it('calls GitHub once per 6h, shared between concurrent callers', async () => {
    installed('26.12.0-beta.5');
    const fetchAdvisories = vi.fn().mockResolvedValue(ALL);
    const service = serviceWith(fetchAdvisories);
    const [first, second] = await Promise.all([service.getAlert(), service.getAlert()]);
    expect(second).toEqual(first);
    await service.getAlert();
    expect(fetchAdvisories).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(6 * 60 * 60 * 1000);
    await service.getAlert();
    expect(fetchAdvisories).toHaveBeenCalledTimes(2);
  });

  it('stays silent, without retrying, when GitHub cannot be reached', async () => {
    installed('26.12.0-beta.5');
    const fetchAdvisories = vi.fn().mockRejectedValue(new Error('ENOTFOUND'));
    const service = serviceWith(fetchAdvisories);
    await expect(service.getAlert()).resolves.toBeNull();
    await expect(service.getAlert()).resolves.toBeNull();
    expect(fetchAdvisories).toHaveBeenCalledTimes(1);
  });

  it('keeps the last good answer when a later refresh fails', async () => {
    installed('26.12.0-beta.5');
    const fetchAdvisories = vi.fn().mockResolvedValueOnce(ALL).mockRejectedValue(new Error('503'));
    const service = serviceWith(fetchAdvisories);
    await service.getAlert();
    vi.advanceTimersByTime(6 * 60 * 60 * 1000);
    await expect(service.getAlert()).resolves.toMatchObject({ advisoryIds: ['GHSA-h'] });
  });
});
