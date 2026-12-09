/**
 * Walks a store's local root and its bucket, merged by object key. Sizes are taken at listing time so
 * the runner never needs a HEAD per file.
 */
import { createReadStream, Dirent, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Readable } from 'node:stream';

import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';

import { buildS3ClientFromEnv } from '../s3-client';
import { BackupSourceFile } from './backup-source';

export interface LocalAndS3SourceConfig {
  /** Imported from the store, so a test repointing its directory is honoured. */
  root: string;
  /** First segment of every backup object key (`archive`, `inbound`). */
  keyPrefix: string;
  /** Env-var family whose credentials read the bucket; no `_BUCKET` set skips the S3 half. */
  s3EnvPrefix: 'ARCHIVE_S3' | 'INBOUND_S3';
  /** Local file names that are not store content and must not be backed up. */
  skipLocalFile?: (name: string) => boolean;
}

function listLocalSources(config: LocalAndS3SourceConfig): BackupSourceFile[] {
  const { root } = config;
  const files: BackupSourceFile[] = [];

  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // A missing root is a fresh instance: nothing to back up, not an error.
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (config.skipLocalFile?.(entry.name)) continue;
      const size = statSync(full).size;
      // S3 keys always use `/`, whatever the OS running the tests.
      const key = `${config.keyPrefix}/${relative(root, full).split(sep).join('/')}`;
      files.push({ key, size, read: async () => createReadStream(full) });
    }
  };
  walk(root);
  return files;
}

async function listS3Sources(config: LocalAndS3SourceConfig): Promise<BackupSourceFile[]> {
  const bucket = process.env[`${config.s3EnvPrefix}_BUCKET`];
  if (!bucket) return [];

  const client = buildS3ClientFromEnv(config.s3EnvPrefix);
  const files: BackupSourceFile[] = [];
  let continuationToken: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: continuationToken }),
    );
    for (const object of page.Contents ?? []) {
      if (!object.Key || object.Size === undefined) continue;
      const key = object.Key;
      files.push({
        key: `${config.keyPrefix}/${key.split(sep).join('/')}`,
        size: object.Size,
        read: async () => {
          const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
          // Already a Node `Readable`; `transformToByteArray()` would buffer the whole object.
          if (!result.Body) throw new Error(`GetObject ${key} returned no body`);
          return result.Body as Readable;
        },
      });
    }
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);
  return files;
}

/** A file migrated between providers can surface the same key twice; keys mean identical bytes. */
export async function listLocalAndS3Sources(config: LocalAndS3SourceConfig): Promise<BackupSourceFile[]> {
  const seen = new Set<string>();
  const merged: BackupSourceFile[] = [];
  for (const file of [...listLocalSources(config), ...(await listS3Sources(config))]) {
    if (seen.has(file.key)) continue;
    seen.add(file.key);
    merged.push(file);
  }
  return merged;
}
