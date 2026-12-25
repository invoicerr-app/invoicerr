import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// Databases already hold this revision from the time it was written by hand: never lower it.
const BASE_REVISION = 5;

// Each change to countries/data adds one file under revisions/ (see its README).
const revisionFiles = readdirSync(join(__dirname, 'revisions')).filter(
  (name) => name.endsWith('.md') && name !== 'README.md',
);

export const CATALOG_REVISION = BASE_REVISION + revisionFiles.length;
