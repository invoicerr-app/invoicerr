import { randomBytes } from 'node:crypto';

import { initFieldEncryption } from '../boot';

export const quietLog = { log: () => {}, warn: () => {} };

/** Turns field encryption on against a fake KMS. */
export async function enableTestEncryption(
  extra: Record<string, string> = {},
  unwrapDataKey: (wrapped: string) => Promise<Buffer> = async () => randomBytes(32),
): Promise<void> {
  await initFieldEncryption({
    env: {
      FIELD_ENCRYPTION_ENABLED: 'true',
      OKMS_ENDPOINT: 'https://kms.example.test/api/okms-id',
      OKMS_SERVICE_KEY_ID: 'svc',
      OKMS_CERT_PATH: '/certs/okms.crt',
      OKMS_KEY_PATH: '/certs/okms.key',
      FIELD_KEYS: 'k1:wrapped-k1',
      FIELD_KEY_CURRENT: 'k1',
      BLIND_INDEX_KEY: 'wrapped-index',
      ...extra,
    },
    fileExists: () => true,
    createKms: () => ({ unwrapDataKey }),
    log: quietLog,
  });
}

/** Two data keys that stay the same across calls, to test a rotation. Plaintext stays readable. */
export function rotatingTestEncryption(): (currentKeyId: 'k1' | 'k2') => Promise<void> {
  const keys: Record<string, Buffer> = {
    'wrapped-k1': randomBytes(32),
    'wrapped-k2': randomBytes(32),
    'wrapped-index': randomBytes(32),
  };
  return (currentKeyId) =>
    enableTestEncryption(
      {
        FIELD_KEYS: 'k1:wrapped-k1,k2:wrapped-k2',
        FIELD_KEY_CURRENT: currentKeyId,
        ALLOW_PLAINTEXT_READ: 'true',
      },
      async (wrapped) => Buffer.from(keys[wrapped]),
    );
}
