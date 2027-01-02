import { ADVISORIES_PAGE_URL, fetchGithubAdvisories } from './github-advisory-client';

const entry = {
  ghsa_id: 'GHSA-aaaa',
  severity: 'critical',
  html_url: 'https://github.com/invoicerr-app/invoicerr/security/advisories/GHSA-aaaa',
  withdrawn_at: null,
  vulnerabilities: [{ vulnerable_version_range: '<= 26.12.0-beta.3', patched_versions: '26.12.0-beta.4' }],
};

function answer(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

describe('fetchGithubAdvisories', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the severity, the link, the range and the fix', async () => {
    answer([entry]);
    await expect(fetchGithubAdvisories()).resolves.toEqual([
      {
        id: 'GHSA-aaaa',
        severity: 'critical',
        url: entry.html_url,
        affected: [{ range: '<= 26.12.0-beta.3', patchedVersion: '26.12.0-beta.4' }],
      },
    ]);
  });

  it('drops withdrawn and unusable entries, and reads a missing severity as high', async () => {
    answer([
      null,
      {},
      { ...entry, withdrawn_at: '2027-01-01T00:00:00Z' },
      { ...entry, vulnerabilities: [{}] },
      { ...entry, severity: null },
    ]);
    const advisories = await fetchGithubAdvisories();
    expect(advisories.map(({ severity }) => severity)).toEqual(['high']);
  });

  it.each([
    'https://evil.example/invoicerr-app/invoicerr/security/advisories/GHSA-aaaa',
    `${ADVISORIES_PAGE_URL}.evil.example/GHSA-aaaa`,
    'javascript:alert(1)',
    null,
  ])('replaces the link %j with the advisory list', async (link) => {
    answer([{ ...entry, html_url: link }]);
    const [advisory] = await fetchGithubAdvisories();
    expect(advisory.url).toBe(ADVISORIES_PAGE_URL);
  });

  it.each([
    ['an HTTP error', { message: 'rate limited' }, 403],
    ['a body that is not a list', { message: 'nope' }, 200],
  ])('throws on %s', async (_label, body, status) => {
    answer(body, status);
    await expect(fetchGithubAdvisories()).rejects.toThrow('GitHub security advisories API');
  });
});
