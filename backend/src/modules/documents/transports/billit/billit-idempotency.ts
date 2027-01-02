import { createHash } from 'node:crypto';

/** The alphanumeric key Billit deduplicates on: the same for every attempt at one document or payment.
 *  https://docs.billit.be/docs/idempotency-v2 */
export function billitIdempotencyKey(kind: 'peppol' | 'order' | 'payment', id: string): string {
  return createHash('sha256').update(`${kind}:${id}`).digest('hex').slice(0, 32);
}
