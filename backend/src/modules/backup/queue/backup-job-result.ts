/**
 * JSON-safe job return value. BullMQ `JSON.stringify`s it, which throws on a `bigint`; a decimal
 * string stays exact past `Number.MAX_SAFE_INTEGER`.
 */
import { RunBackupSweepResult } from '../backup-runner';

export type BackupSweepJobResult = Omit<RunBackupSweepResult, 'bytesUploaded'> & {
  bytesUploaded: string;
};

export function toBackupSweepJobResult(result: RunBackupSweepResult): BackupSweepJobResult {
  return { ...result, bytesUploaded: result.bytesUploaded.toString() };
}
