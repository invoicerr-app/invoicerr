/**
 * Streaming AES-256-GCM for backup artifacts. Format: `[12-byte IV][ciphertext][16-byte tag]`, one
 * GCM invocation per artifact (artifacts stay far below GCM's single-invocation limit).
 *
 * `BACKUP_ENCRYPTION_KEY` is deliberately separate from `CREDENTIALS_ENCRYPTION_KEY`: a leak of one
 * must not expose the other, and a restore onto a fresh instance must need only this key.
 * A missing key throws instead of disabling the module: a silently inert backup is only noticed when
 * a restore is needed.
 */
import { createCipheriv, createDecipheriv, type DecipherGCM, randomBytes } from 'node:crypto';
import { Transform } from 'node:stream';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;

/** Ciphertext size minus plaintext size: GCM adds no padding, only the IV and the tag. */
export const BACKUP_ENCRYPTION_OVERHEAD_BYTES = IV_LEN + TAG_LEN;

function resolveBackupKey(): Buffer | null {
  const raw = process.env.BACKUP_ENCRYPTION_KEY;
  if (!raw) return null;

  // Same acceptance rule as `secret-crypto.ts`, duplicated so the two keys never share code.
  let buf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    buf = Buffer.from(raw, 'hex');
  } else {
    buf = Buffer.from(raw, 'base64');
  }
  if (buf.length !== 32) return null;
  return buf;
}

export function isBackupEncryptionAvailable(): boolean {
  return resolveBackupKey() !== null;
}

function requireBackupKey(): Buffer {
  const key = resolveBackupKey();
  if (!key) {
    throw new Error(
      'BACKUP_ENCRYPTION_KEY is missing or invalid (must be 32 bytes, hex or base64) — refusing to ' +
        'read/write backup artifacts in the clear. Generate one with: openssl rand -hex 32 — and store ' +
        'it somewhere that survives the loss of THIS instance: losing this key loses every backup ' +
        'encrypted with it, permanently (see documentation/docs/user-guide/backups.md).',
    );
  }
  return key;
}

/** Plaintext stream to `[iv][ciphertext][tag]`. An empty input still yields a well-formed artifact. */
export function createBackupEncryptStream(): Transform {
  const key = requireBackupKey();
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv, { authTagLength: TAG_LEN });
  let headerSent = false;

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        const parts: Buffer[] = [];
        if (!headerSent) {
          parts.push(iv);
          headerSent = true;
        }
        parts.push(cipher.update(chunk));
        callback(null, Buffer.concat(parts));
      } catch (error) {
        callback(error as Error);
      }
    },
    flush(callback) {
      try {
        const parts: Buffer[] = [];
        if (!headerSent) {
          parts.push(iv);
          headerSent = true;
        }
        parts.push(cipher.final());
        parts.push(cipher.getAuthTag());
        callback(null, Buffer.concat(parts));
      } catch (error) {
        callback(error as Error);
      }
    },
  });
}

/**
 * Inverse of `createBackupEncryptStream()`. Only the last `TAG_LEN` bytes are held back, since the
 * tag is known only at end of stream; Node accepts `setAuthTag()` any time before `final()`.
 */
export function createBackupDecryptStream(): Transform {
  const key = requireBackupKey();
  let ivBuffer = Buffer.alloc(0);
  // `ReturnType<typeof createDecipheriv>` resolves to the generic overload, which lacks `setAuthTag`.
  let decipher: DecipherGCM | null = null;
  let tail = Buffer.alloc(0);

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        let data = chunk;
        if (!decipher) {
          ivBuffer = Buffer.concat([ivBuffer, data]);
          if (ivBuffer.length < IV_LEN) {
            callback();
            return;
          }
          const iv = ivBuffer.subarray(0, IV_LEN);
          decipher = createDecipheriv(ALGO, key, iv, { authTagLength: TAG_LEN });
          data = ivBuffer.subarray(IV_LEN);
        }

        const combined = Buffer.concat([tail, data]);
        if (combined.length <= TAG_LEN) {
          // Could still be the trailing tag.
          tail = combined;
          callback();
          return;
        }
        const ciphertext = combined.subarray(0, combined.length - TAG_LEN);
        tail = combined.subarray(combined.length - TAG_LEN);
        callback(null, decipher.update(ciphertext));
      } catch (error) {
        callback(error as Error);
      }
    },
    flush(callback) {
      try {
        if (!decipher) {
          callback(new Error('backup artifact is shorter than its IV header — corrupt or truncated'));
          return;
        }
        if (tail.length !== TAG_LEN) {
          callback(new Error('backup artifact is missing its authentication tag — corrupt or truncated'));
          return;
        }
        decipher.setAuthTag(tail);
        callback(null, decipher.final());
      } catch (error) {
        callback(error as Error);
      }
    },
  });
}
