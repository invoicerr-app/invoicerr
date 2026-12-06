#!/usr/bin/env -S npx tsx
/**
 * Standalone encrypt/decrypt filter. Depends on nothing but `backup-crypto.ts` and
 * `BACKUP_ENCRYPTION_KEY`, so it still works once the instance that produced the backup is gone.
 *
 *   BACKUP_ENCRYPTION_KEY=... npx tsx src/modules/backup/backup-crypto-cli.ts encrypt < plain > artifact.enc
 *   BACKUP_ENCRYPTION_KEY=... npx tsx src/modules/backup/backup-crypto-cli.ts decrypt < artifact.enc > plain
 *
 * Compress before encrypting, never after (ciphertext does not compress):
 *   pg_dump "$DATABASE_URL" | gzip | npx tsx .../backup-crypto-cli.ts encrypt > db-YYYY-MM-DD.sql.gz.enc
 *   npx tsx .../backup-crypto-cli.ts decrypt < db-YYYY-MM-DD.sql.gz.enc | gunzip | psql "$DATABASE_URL"
 */
import { pipeline } from 'node:stream/promises';

import { createBackupDecryptStream, createBackupEncryptStream } from './backup-crypto';

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (mode !== 'encrypt' && mode !== 'decrypt') {
    process.stderr.write(
      'usage: backup-crypto-cli.ts <encrypt|decrypt>   (reads stdin, writes stdout, needs BACKUP_ENCRYPTION_KEY)\n',
    );
    process.exitCode = 2;
    return;
  }

  // Throws before stdin is read when the key is missing or malformed.
  const transform = mode === 'encrypt' ? createBackupEncryptStream() : createBackupDecryptStream();
  await pipeline(process.stdin, transform, process.stdout);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
