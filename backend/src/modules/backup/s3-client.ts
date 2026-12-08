/**
 * One independent client per env-var family: `ARCHIVE_S3` and `INBOUND_S3` (read-only sources) and
 * `BACKUP_S3` (the destination). Never shared: a separate destination exists to survive the loss of
 * the primary one, often on another provider.
 */
import { S3Client } from '@aws-sdk/client-s3';
import { buildS3ClientFromEnv as buildS3ClientFromPrefix } from '@/lib/s3-client';

/** See `lib/s3-client.ts` for the variables read under `envPrefix`. */
export function buildS3ClientFromEnv(envPrefix: 'ARCHIVE_S3' | 'BACKUP_S3' | 'INBOUND_S3'): S3Client {
  return buildS3ClientFromPrefix(
    envPrefix,
    (name) => `"${name}" is not set — the instance backup module needs it to reach S3.`,
  );
}
