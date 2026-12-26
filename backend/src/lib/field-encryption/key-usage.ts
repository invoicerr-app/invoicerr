import { ENCRYPTED_COLUMNS, getFieldCipher } from './boot';
import { listStoredCiphertextKeyIds } from './ciphertext-probe';
import type { BackfillLog } from './backfill';

/**
 * Says which data keys the stored values still need, so an old one is not removed too early. Call it once
 * every backfill has run. Does nothing when field encryption is off.
 */
export async function logKeyUsage(log: BackfillLog): Promise<void> {
  const cipher = getFieldCipher();
  if (!cipher) return;
  const used = await listStoredCiphertextKeyIds(ENCRYPTED_COLUMNS);
  const old = cipher.keyIds.filter((id) => id !== cipher.currentKeyId);
  const stillUsed = old.filter((id) => used.includes(id));
  const unused = old.filter((id) => !used.includes(id));
  if (stillUsed.length > 0) {
    log.warn(`Data key(s) ${stillUsed.join(', ')} still encrypt stored values: keep them in FIELD_KEYS.`);
  }
  if (unused.length > 0) {
    log.log(
      `No stored value uses data key(s) ${unused.join(', ')}. Remove them from FIELD_KEYS only once every process runs with the new current key and no kept backup was written with them.`,
    );
  }
}
