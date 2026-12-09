/**
 * Everything in the inbound-file store: received invoices, expense attachments and company logos,
 * which cannot be told apart at this layer. Local and S3 alike, because the store reads and writes
 * only through the current `INBOUND_STORAGE`, so a file left on the other provider would otherwise
 * never be backed up.
 */
import { inboundRoot } from '@/modules/documents/received-invoices/storage';

import { BackupSourceFile } from './backup-source';
import { listLocalAndS3Sources } from './local-and-s3-source';

/** Local root and `INBOUND_S3_*` bucket, merged and deduplicated by `local-and-s3-source.ts`. */
export async function listInboundBackupSources(): Promise<BackupSourceFile[]> {
  return listLocalAndS3Sources({
    root: inboundRoot(),
    keyPrefix: 'inbound',
    s3EnvPrefix: 'INBOUND_S3',
  });
}
