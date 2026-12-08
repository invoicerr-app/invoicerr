/**
 * Env vars of the backup module. Read on every call, never cached, so a changed value applies on the
 * next call.
 */

export function backupS3Bucket(): string | undefined {
  return process.env.BACKUP_S3_BUCKET || undefined;
}

/** Read once at boot to decide whether the module enters the DI graph at all. */
export function isBackupEnabled(): boolean {
  return !!backupS3Bucket();
}

/** Without trailing slash, `''` when unset. */
export function backupS3Prefix(): string {
  const raw = process.env.BACKUP_S3_PREFIX;
  if (!raw) return '';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

/** Default: daily at 03:00 UTC. Scheduled as a BullMQ repeatable, like every periodic job here. */
export function readBackupScheduleCron(): string {
  return process.env.BACKUP_S3_SCHEDULE ?? '0 3 * * *';
}
