/**
 * Writes to the backup bucket (`BACKUP_S3_*`): a HEAD size check, then an encrypted upload.
 * `Upload` (multipart) is used instead of `PutObjectCommand` because the encrypted stream has no
 * known length, and it buffers only `partSize x queueSize` bytes, never the whole artifact.
 */
import type { Readable } from 'node:stream';

import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { Injectable } from '@nestjs/common';

import { isMissingObjectError } from '@/lib/s3-client';

import { createBackupEncryptStream } from './backup-crypto';
import { backupS3Bucket, backupS3Prefix } from './backup.constants';
import { buildS3ClientFromEnv } from './s3-client';

function requireBucket(): string {
  const bucket = backupS3Bucket();
  if (!bucket) {
    // Unreachable while the module is only wired when `isBackupEnabled()` is true.
    throw new Error('BACKUP_S3_BUCKET is not set — the backup module should never run without it.');
  }
  return bucket;
}

@Injectable()
export class BackupDestination {
  private client: S3Client | undefined;

  private getClient(): S3Client {
    if (!this.client) this.client = buildS3ClientFromEnv('BACKUP_S3');
    return this.client;
  }

  private objectKey(key: string): string {
    const prefix = backupS3Prefix();
    return prefix ? `${prefix}/${key}` : key;
  }

  /** `null` when the key does not exist. Any other error propagates: treating it as missing would
   *  silently re-upload everything on every run. */
  async existingSize(key: string): Promise<number | null> {
    try {
      const result = await this.getClient().send(
        new HeadObjectCommand({ Bucket: requireBucket(), Key: this.objectKey(key) }),
      );
      return result.ContentLength ?? null;
    } catch (err) {
      if (isMissingObjectError(err)) return null;
      throw err;
    }
  }

  /** Encrypts `source` and streams it to the destination; a missing key throws before any upload. */
  async upload(key: string, source: Readable): Promise<void> {
    const encrypted = createBackupEncryptStream();
    // `pipe` does not forward source errors; without this a failed read stalls `Upload` forever.
    source.on('error', (err) => encrypted.destroy(err));

    const upload = new Upload({
      client: this.getClient(),
      params: { Bucket: requireBucket(), Key: this.objectKey(key), Body: source.pipe(encrypted) },
    });
    await upload.done();
  }
}
