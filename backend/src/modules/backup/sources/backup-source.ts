import type { Readable } from 'node:stream';

/** Provider-agnostic source file: the runner never knows whether it is local or S3. */
export interface BackupSourceFile {
  /** Relative, content-addressed key (without `BACKUP_S3_PREFIX`): same key means same bytes. */
  key: string;
  /** Plaintext size, known from listing. */
  size: number;
  /** Opens a stream, never a whole-file buffer; called only when the file needs uploading. */
  read(): Promise<Readable>;
}
