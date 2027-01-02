/**
 * Fetches this repository's published security advisories, anonymously: nothing about the instance
 * is sent. Same rules as `github-release-client.ts` (timeout, mandatory `User-Agent`, errors thrown
 * to the caller, which swallows them).
 */
const GITHUB_REPO = 'invoicerr-app/invoicerr';
const ADVISORIES_URL = `https://api.github.com/repos/${GITHUB_REPO}/security-advisories?state=published&per_page=100`;

export const ADVISORIES_PAGE_URL = `https://github.com/${GITHUB_REPO}/security/advisories`;

const FETCH_TIMEOUT_MS = 5_000;

export type AdvisorySeverity = 'low' | 'medium' | 'high' | 'critical';

export interface SecurityAdvisory {
  id: string;
  severity: AdvisorySeverity;
  url: string;
  affected: { range: string; patchedVersion: string | null }[];
}

export interface GithubAdvisoryClientPort {
  fetchAdvisories(): Promise<SecurityAdvisory[]>;
}

export class RealGithubAdvisoryClient implements GithubAdvisoryClientPort {
  fetchAdvisories(): Promise<SecurityAdvisory[]> {
    return fetchGithubAdvisories();
  }
}

interface AdvisoryApiEntry {
  ghsa_id?: unknown;
  severity?: unknown;
  html_url?: unknown;
  withdrawn_at?: unknown;
  vulnerabilities?: unknown;
}

interface VulnerabilityApiEntry {
  vulnerable_version_range?: unknown;
  patched_versions?: unknown;
}

const SEVERITIES: readonly AdvisorySeverity[] = ['low', 'medium', 'high', 'critical'];

/** The link ends up in a security banner: only a page under this repository's advisories is kept. */
function advisoryUrl(value: unknown): string {
  return typeof value === 'string' && value.startsWith(`${ADVISORIES_PAGE_URL}/`)
    ? value
    : ADVISORIES_PAGE_URL;
}

function toAdvisory(entry: AdvisoryApiEntry | null): SecurityAdvisory | null {
  if (!entry || typeof entry.ghsa_id !== 'string' || entry.withdrawn_at) return null;
  if (!Array.isArray(entry.vulnerabilities)) return null;

  const affected = (entry.vulnerabilities as (VulnerabilityApiEntry | null)[]).flatMap((vulnerability) => {
    const range = vulnerability?.vulnerable_version_range;
    if (typeof range !== 'string' || !range.trim()) return [];
    const patched = vulnerability?.patched_versions;
    return [{ range, patchedVersion: typeof patched === 'string' && patched.trim() ? patched.trim() : null }];
  });
  if (affected.length === 0) return null;

  return {
    id: entry.ghsa_id,
    // An advisory published without a severity is treated as high: never played down by omission.
    severity: SEVERITIES.find((severity) => severity === entry.severity) ?? 'high',
    url: advisoryUrl(entry.html_url),
    affected,
  };
}

export async function fetchGithubAdvisories(): Promise<SecurityAdvisory[]> {
  const response = await fetch(ADVISORIES_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'invoicerr-instance-update-check',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub security advisories API responded with HTTP ${response.status}`);
  }
  const body: unknown = await response.json();
  if (!Array.isArray(body)) {
    throw new TypeError('GitHub security advisories API did not return a list.');
  }

  return (body as (AdvisoryApiEntry | null)[]).flatMap((entry) => toAdvisory(entry) ?? []);
}
