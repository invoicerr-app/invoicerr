#!/usr/bin/env node
/**
 * CI guard for the catalog revision: a change to a country file must add a file under
 * catalog-release/revisions/, and no such file may be deleted or renamed (the revision is their count).
 *
 * Usage: node backend/scripts/catalog-revision-check.mjs [base-ref]   (default HEAD^1, what CI uses)
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv[2] ?? 'HEAD^1';
const DATA = 'src/modules/documents/countries/data';
const REVISIONS = 'src/modules/documents/catalog-release/revisions';

const args = ['diff', '--no-renames', '--name-status', '--relative', base, 'HEAD', '--', DATA, REVISIONS];
const changes = execFileSync('git', args, { cwd: root, encoding: 'utf8' })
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
  console.error(`Catalog revision check failed:\n${errors.map((error) => `  - ${error}`).join('\n')}`);
  process.exit(1);
}
console.log('Catalog revision check OK.');
