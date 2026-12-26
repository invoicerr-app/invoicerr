import { getFieldCipher } from './boot';
import { type FieldCipher, type FieldLocation, isFieldCiphertext } from './field-cipher';

const BATCH_SIZE = 200;

export interface BackfillLog {
  log(message: string): void;
  warn(message: string): void;
}

export interface BackfillResult {
  /** Rows rewritten: encrypted, moved to the current data key or re-indexed. */
  updated: number;
  /** Rows changed by someone else between the read and the write. Retried at the next boot. */
  skipped: number;
  /** Rows whose stored value could not be decrypted. */
  failed: number;
}

export interface BackfillJob<Row extends { id: string }> {
  model: string;
  /** What the summary names, as in "backfill of <subject>". */
  subject: string;
  /** What the summary says no plaintext is left of. */
  noun: string;
  /** The next rows in id order, after the given id. */
  findBatch(after: string | undefined, take: number): Promise<Row[]>;
  /** Writes one row if it still holds what was read. Null when it is already up to date. */
  updateRow(cipher: FieldCipher, row: Row): Promise<{ count: number } | null>;
}

/** The new value of one column, or undefined when the stored one is already up to date. */
export function nextCiphertext(
  cipher: FieldCipher,
  location: FieldLocation,
  value: string,
): string | undefined {
  if (!isFieldCiphertext(value)) return cipher.encrypt(value, location);
  return cipher.needsRotation(value) ? cipher.reEncrypt(value, location) : undefined;
}

/**
 * Walks the rows of one model and rewrites the stale ones. Idempotent, so an interrupted run resumes by
 * running again. Does nothing, and reads nothing, when field encryption is off.
 */
export async function runBackfill<Row extends { id: string }>(
  job: BackfillJob<Row>,
  log: BackfillLog,
): Promise<BackfillResult> {
  const result: BackfillResult = { updated: 0, skipped: 0, failed: 0 };
  const cipher = getFieldCipher();
  if (!cipher) return result;

  let after: string | undefined;
  for (;;) {
    const rows = await job.findBatch(after, BATCH_SIZE);
    for (const row of rows) await backfillRow(job, cipher, row, result, log);
    if (rows.length < BATCH_SIZE) break;
    after = rows[rows.length - 1].id;
  }

  const summary = `Field encryption backfill of ${job.subject}: ${result.updated} row(s) updated, ${result.skipped} skipped, ${result.failed} failed`;
  if (result.skipped || result.failed) {
    log.warn(`${summary}. Keep ALLOW_PLAINTEXT_READ and restart to run it again.`);
  } else {
    log.log(`${summary}. No plaintext ${job.noun} is left.`);
  }
  return result;
}

async function backfillRow<Row extends { id: string }>(
  job: BackfillJob<Row>,
  cipher: FieldCipher,
  row: Row,
  result: BackfillResult,
  log: BackfillLog,
): Promise<void> {
  try {
    const written = await job.updateRow(cipher, row);
    if (!written) return;
    if (written.count > 0) result.updated += 1;
    else result.skipped += 1;
  } catch (err) {
    result.failed += 1;
    log.warn(`Field encryption backfill of ${job.model} ${row.id} failed: ${(err as Error).message}`);
  }
}
