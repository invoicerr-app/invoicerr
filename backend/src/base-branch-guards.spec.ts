/** Runs the two CI guards that compare a branch with its base, each in a throwaway git repository. */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '..', '..');
const CATALOG_CHECK = 'backend/scripts/catalog-revision-check.mjs';
const LENGTH_CHECK = 'frontend/scripts/file-length-check.mjs';
const COUNTRY = 'backend/src/modules/documents/countries/data/fr.json';
const REVISION = 'backend/src/modules/documents/catalog-release/revisions/first.md';
const BIG = 'frontend/src/big.ts';

let repo: string;

function git(...args: string[]) {
  const config = ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];
  execFileSync('git', [...config, ...args], { cwd: repo, stdio: 'pipe' });
}

function write(path: string, content: string) {
  mkdirSync(join(repo, dirname(path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

const lines = (count: number) => 'export {};\n'.repeat(count);

function commit() {
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
}

/** origin/dev moves ahead with one commit, and the checkout stays on a branch that left before it. */
function advanceDev(change: () => void) {
  git('checkout', '-q', '-b', 'dev-tip');
  change();
  commit();
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  git('checkout', '-q', '-');
}

function check(script: string, ...args: string[]) {
  const { status, stderr } = spawnSync('node', [join(repo, script), ...args], {
    cwd: repo,
    encoding: 'utf8',
  });
  return { status, stderr };
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'base-guards-'));
  for (const script of [CATALOG_CHECK, LENGTH_CHECK]) {
    mkdirSync(join(repo, dirname(script)), { recursive: true });
    copyFileSync(join(REPO_ROOT, script), join(repo, script));
  }
  write(COUNTRY, '{}\n');
  write(REVISION, 'first\n');
  write(BIG, lines(400));
  git('init', '-q');
  commit();
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe('catalog revision guard', () => {
  it('fails when a country file changes without a new revision file', () => {
    write(COUNTRY, '{ "a": 1 }\n');
    commit();

    expect(check(CATALOG_CHECK)).toMatchObject({ status: 1, stderr: expect.stringContaining('add a file') });
  });

  it('passes when the change adds its revision file', () => {
    write(COUNTRY, '{ "a": 1 }\n');
    write(REVISION.replace('first', 'second'), 'second\n');
    commit();

    expect(check(CATALOG_CHECK).status).toBe(0);
  });

  it('fails when a revision file is deleted', () => {
    rmSync(join(repo, REVISION));
    commit();

    expect(check(CATALOG_CHECK)).toMatchObject({ status: 1, stderr: expect.stringContaining('backwards') });
  });

  it('sees a revision file with a non-ASCII name', () => {
    const accented = REVISION.replace('first', 'révision');
    write(accented, 'accented\n');
    commit();
    rmSync(join(repo, accented));
    commit();

    expect(check(CATALOG_CHECK)).toMatchObject({ status: 1, stderr: expect.stringContaining('backwards') });
  });

  it('fails when the data directory is gone', () => {
    rmSync(join(repo, dirname(COUNTRY)), { recursive: true });
    commit();

    expect(check(CATALOG_CHECK)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('does not exist'),
    });
  });

  it('with --dev, ignores revision files added on dev since the branch left it', () => {
    advanceDev(() => write(REVISION.replace('first', 'second'), 'second\n'));

    expect(check(CATALOG_CHECK, '--dev').status).toBe(0);
  });
});

describe('file length guard', () => {
  it('lets an oversized file shrink or be renamed', () => {
    write(BIG, lines(350));
    renameSync(join(repo, BIG), join(repo, 'frontend/src/renamed.ts'));
    commit();

    expect(check(LENGTH_CHECK).status).toBe(0);
  });

  it('fails when an oversized file grows', () => {
    write(BIG, lines(401));
    commit();

    expect(check(LENGTH_CHECK)).toMatchObject({ status: 1, stderr: expect.stringContaining('may not grow') });
  });

  it('with --dev, compares with the point where the branch left dev', () => {
    advanceDev(() => write(BIG, lines(350)));

    expect(check(LENGTH_CHECK, '--dev').status).toBe(0);
  });

  it('fails when a file becomes oversized', () => {
    write('frontend/src/new.ts', lines(301));
    commit();

    expect(check(LENGTH_CHECK)).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('newly oversized'),
    });
  });
});
