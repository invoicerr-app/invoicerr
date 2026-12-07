/**
 * Archived legal artifacts, local and S3 alike: an operator who switched `ARCHIVE_STORAGE` has
 * archives in both places. The S3 half runs whenever `ARCHIVE_S3_BUCKET` is set, whatever the current
 * `ARCHIVE_STORAGE`.
 */
import { archiveRoot, isArchiveWitnessFile } from '@/modules/documents/archive/storage';

import { BackupSourceFile } from './backup-source';
import { listLocalAndS3Sources } from './local-and-s3-source';

/** Local root and `ARCHIVE_S3_*` bucket, merged and deduplicated by `local-and-s3-source.ts`. */
export async function listArchiveBackupSources(): Promise<BackupSourceFile[]> {
  return listLocalAndS3Sources({
    root: archiveRoot(),
    keyPrefix: 'archive',
    s3EnvPrefix: 'ARCHIVE_S3',
    // Storage-sharing witness files are bookkeeping, not archives, and get a new name on every boot.
    skipLocalFile: isArchiveWitnessFile,
  });
}
