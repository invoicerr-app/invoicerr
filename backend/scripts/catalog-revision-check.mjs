#!/usr/bin/env node
/**
 * CI guard for the catalog revision: a change to a country file must add a file under
 * catalog-release/revisions/, and no such file may be deleted or renamed (the revision is their count).
 *
 * Usage: node backend/scripts/catalog-revision-check.mjs         against HEAD^1, what CI uses
 *        node backend/scripts/catalog-revision-check.mjs --dev   against the point where the branch left origin/dev
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// An absolute path, so that PATH cannot substitute another program.
const GIT = '/usr/bin/git';
const DATA = 'src/modules/documents/countries/data';
const REVISIONS = 'src/modules/documents/catalog-release/revisions';

const git = (...args) => execFileSync(GIT, args, { cwd: root, encoding: 'utf8' });
const base = process.argv.includes('--dev') ? git('merge-base', 'origin/dev', 'HEAD').trim() : 'HEAD^1';

// A moved directory would otherwise match no change and pass.
if (!existsSync(join(root, DATA))) {
  console.error(`Catalog revision check failed: backend/${DATA} does not exist.`);
  process.exit(1);
}

// Without core.quotePath=false, git quotes non-ASCII names and they match neither directory.
const diff = ['diff', '--no-renames', '--name-status', '--relative', base, 'HEAD', '--', DATA, REVISIONS];
const changes = git('-c', 'core.quotePath=false', ...diff)
  .split('\n')
  .filter(Boolean)
  .map((line) => line.split('\t'));

const isDataFile = (path) => dirname(path) === DATA && path.endsWith('.json');
const isRevision = (path) =>
  dirname(path) === REVISIONS && path.endsWith('.md') && !path.endsWith('/README.md');

const errors = changes
  .filter(([status, path]) => status === 'D' && isRevision(path))
  .map(([, path]) => `${path} was deleted or renamed: the catalog revision would go backwards. Restore it.`);

const dataChanged = changes.some(([, path]) => isDataFile(path));
const revisionAdded = changes.some(([status, path]) => status === 'A' && isRevision(path));
if (dataChanged && !revisionAdded) {
  errors.push(`A country file changed: add a file under backend/${REVISIONS}/ (see its README).`);
}

if (errors.length) {
  const list = errors.map((error) => `  - ${error}`).join('\n');
  console.error(`Catalog revision check failed:\n${list}`);
  process.exit(1);
}
console.log('Catalog revision check OK.');
