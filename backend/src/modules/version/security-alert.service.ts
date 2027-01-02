/**
 * Tells whether the installed version is covered by a published security advisory. Same contract as
 * `version.service.ts`: never blocking, cached 6h, concurrent callers share one fetch, a failure is
 * never surfaced, and `DISABLE_UPDATE_CHECK` means no outbound call at all.
 *
 * Only a real release build is compared (`fromBuildRef`): a branch build or a source checkout gets no
 * alert. No alert is never a statement that the instance is safe.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';

import { getInstalledVersion } from '@/lib/app-version';
import { type ParsedVersion, compareVersions, parseVersion } from '@/lib/semver-lite';

import {
  ADVISORIES_PAGE_URL,
  type AdvisorySeverity,
  type GithubAdvisoryClientPort,
  type SecurityAdvisory,
} from './github-advisory-client';
import { isUpdateCheckDisabled } from './update-check-flag';
import { isInVersionRange } from './version-range';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h

const SEVERITY_RANK: Record<AdvisorySeverity, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export interface SecurityAlert {
  /** The highest severity among the advisories covering the installed version. */
  severity: AdvisorySeverity;
  /** Their ids, sorted. The frontend remembers dismissed ids, so a new one brings the banner back. */
  advisoryIds: string[];
  /** The advisory itself when there is one, the repository's advisory list when there are several. */
  advisoryUrl: string;
  /** The lowest release no known advisory covers that fixes all of them, or `null` when that cannot
   *  be told: a fix is missing or written in a form this cannot read. */
  fixedVersion: string | null;
}

function covering(advisories: SecurityAdvisory[], version: ParsedVersion) {
  return advisories.flatMap((advisory) =>
    advisory.affected
      .filter(({ range }) => isInVersionRange(version, range))
      .map(({ patchedVersion }) => ({ advisory, patchedVersion })),
  );
}

/** The highest patched version, then again for as long as that release is itself covered by another
 *  advisory: never send someone to a release that is already known to be vulnerable. */
function fixedVersionFor(advisories: SecurityAdvisory[], installed: ParsedVersion): string | null {
  let current = installed;
  let fixed: string | null = null;
  let matches = covering(advisories, current);
  while (matches.length > 0) {
    let next: ParsedVersion | null = null;
    for (const { patchedVersion } of matches) {
      const parsed = patchedVersion ? parseVersion(patchedVersion) : null;
      if (!parsed) return null;
      if (!next || compareVersions(parsed, next) > 0) next = parsed;
    }
    // Must move forward, or an advisory whose patched version sits inside its own range would loop.
    if (!next || compareVersions(next, current) <= 0) return null;
    current = next;
    fixed = next.raw;
    matches = covering(advisories, current);
  }
  return fixed;
}

export function buildSecurityAlert(
  advisories: SecurityAdvisory[],
  installed: ParsedVersion,
): SecurityAlert | null {
  const matched = [...new Set(covering(advisories, installed).map(({ advisory }) => advisory))];
  if (matched.length === 0) return null;

  return {
    severity: matched.reduce<AdvisorySeverity>(
      (highest, { severity }) => (SEVERITY_RANK[severity] > SEVERITY_RANK[highest] ? severity : highest),
      'low',
    ),
    advisoryIds: matched.map(({ id }) => id).sort((a, b) => a.localeCompare(b)),
    advisoryUrl: matched.length === 1 ? matched[0].url : ADVISORIES_PAGE_URL,
    fixedVersion: fixedVersionFor(advisories, installed),
  };
}

@Injectable()
export class SecurityAlertService {
  private readonly logger = new Logger(SecurityAlertService.name);
  private advisories: SecurityAdvisory[] = [];
  private fetchedAt: number | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(
    @Inject('GITHUB_ADVISORY_CLIENT') private readonly githubAdvisoryClient: GithubAdvisoryClientPort,
  ) {}

  async getAlert(): Promise<SecurityAlert | null> {
    if (isUpdateCheckDisabled()) return null;

    const current = getInstalledVersion();
    const installed = current.fromBuildRef ? parseVersion(current.version) : null;
    if (!installed) return null;

    if (this.fetchedAt === null || Date.now() - this.fetchedAt >= CACHE_TTL_MS) {
      this.inFlight ??= this.refresh().finally(() => {
        this.inFlight = null;
      });
    }
    await this.inFlight;

    return buildSecurityAlert(this.advisories, installed);
  }

  private async refresh(): Promise<void> {
    // Stamped before the call: a failure backs off for the whole window too.
    this.fetchedAt = Date.now();
    try {
      this.advisories = await this.githubAdvisoryClient.fetchAdvisories();
    } catch (err) {
      // The previous answer is kept: an unreachable GitHub does not fix a vulnerability.
      this.logger.warn(
        `Security advisory check failed, will retry in ${Math.round(CACHE_TTL_MS / 3_600_000)}h: ${(err as Error).message}`,
      );
    }
  }
}
