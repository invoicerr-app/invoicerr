import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Per-process, per-boot HMAC key, never configured and never persisted. It exists only so that the
 * digests compared below are unpredictable to whoever is doing the guessing. Without it the pair
 * being compared would be two plain SHA-256s, one of which an attacker can compute for any guess;
 * with it, neither side of the comparison is a value to work backwards from, so a guess only ever
 * learns the one bit the caller already returns.
 */
const COMPARISON_KEY = randomBytes(32);

/**
 * Equality of two secrets that leaks neither how much of a guess was right nor the SHAPE of the
 * secret it is compared against. Shared by the Swagger Basic Auth gate and the `/metrics` bearer
 * token check, never `===`.
 *
 * `timingSafeEqual` refuses two buffers of different lengths (it throws), so a caller has to deal
 * with unequal lengths somehow, and returning early on that check is the thing to avoid: the length
 * of a credential is a fact about the credential. A guess shorter or longer than the secret would
 * come back measurably sooner than one of exactly the right length, which hands an attacker the
 * secret's length for free and collapses the space left to search.
 *
 * So each side is reduced to a fixed-size HMAC first, and the comparison is on the two 32-byte
 * digests: always the same size, whatever was supplied, so `timingSafeEqual` always runs and always
 * over the same number of bytes. Hashing before comparing is the standard shape for this (the
 * "double HMAC" comparison) precisely because it makes the length question disappear rather than
 * having to be answered.
 */
export function constantTimeEquals(a: string, b: string): boolean {
  const digest = (value: string): Buffer =>
    createHmac('sha256', COMPARISON_KEY).update(value, 'utf-8').digest();

  return timingSafeEqual(digest(a), digest(b));
}
