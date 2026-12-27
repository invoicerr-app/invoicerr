/**
 * Proves that `create`/`update` encrypt the secret before Prisma, that only `create` returns it in
 * plaintext, that an update leaving it untouched never re-encrypts, and that `send` decrypts before
 * signing, falling back when the blob is unreadable or the value is still plaintext.
 */

import { vi, type Mock } from 'vitest';

process.env.CREDENTIALS_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

import { createHmac } from 'node:crypto';

import { Webhook, WebhookEvent, WebhookType } from '../../../prisma/generated/prisma/client';
import { WebhooksService } from './webhooks.service';
import { isEncryptedWebhookSecret } from './webhook-secret-format';
import { decryptJson, encryptJson } from '@/utils/secret-crypto';
import prisma from '@/prisma/prisma.service';

vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    company: { findUniqueOrThrow: vi.fn() },
    webhook: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}));

const mockedPrisma = prisma as unknown as {
  company: { findUniqueOrThrow: Mock };
  webhook: { findFirst: Mock; create: Mock; update: Mock };
};

const COMPANY_ID = 'company-1';
const COMPANY_ROW = { id: COMPANY_ID, name: 'Acme' };

function makeWebhook(overrides: Partial<Webhook> = {}): Webhook {
  return {
    id: 'wh-1',
    url: 'https://8.8.8.8/hook',
    secret: null,
    type: WebhookType.GENERIC,
    events: [WebhookEvent.WEBHOOK_CREATED],
    companyId: COMPANY_ID,
    ...overrides,
  } as Webhook;
}

describe('WebhooksService — secret encryption', () => {
  let service: WebhooksService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new WebhooksService();
  });

  describe('create', () => {
    it('never stores the plaintext secret in the row handed to Prisma', async () => {
      mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(COMPANY_ROW);
      mockedPrisma.webhook.create.mockImplementation(async ({ data }) =>
        makeWebhook({ secret: data.secret }),
      );

      await service.create(COMPANY_ID, {
        url: 'https://8.8.8.8/hook',
        events: [WebhookEvent.WEBHOOK_CREATED],
        secret: 'my-hmac-secret',
      });

      const persisted = mockedPrisma.webhook.create.mock.calls[0][0].data.secret;
      expect(persisted).not.toBe('my-hmac-secret');
      expect(isEncryptedWebhookSecret(persisted)).toBe(true);
      expect(decryptJson<string>(persisted)).toBe('my-hmac-secret');
    });

    it('still returns the plaintext secret once, to the caller who just supplied it', async () => {
      mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(COMPANY_ROW);
      mockedPrisma.webhook.create.mockImplementation(async ({ data }) =>
        makeWebhook({ secret: data.secret }),
      );

      const { webhook } = await service.create(COMPANY_ID, {
        url: 'https://8.8.8.8/hook',
        events: [WebhookEvent.WEBHOOK_CREATED],
        secret: 'my-hmac-secret',
      });

      expect(webhook.secret).toBe('my-hmac-secret');
    });

    it('leaves a webhook created with no secret exactly as before (empty string, never encrypted)', async () => {
      mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(COMPANY_ROW);
      mockedPrisma.webhook.create.mockImplementation(async ({ data }) =>
        makeWebhook({ secret: data.secret }),
      );

      await service.create(COMPANY_ID, {
        url: 'https://8.8.8.8/hook',
        events: [WebhookEvent.WEBHOOK_CREATED],
      });

      expect(mockedPrisma.webhook.create.mock.calls[0][0].data.secret).toBe('');
    });
  });

  describe('update', () => {
    it('encrypts a newly supplied secret', async () => {
      mockedPrisma.webhook.findFirst.mockResolvedValue(makeWebhook({ secret: null }));
      mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(COMPANY_ROW);
      mockedPrisma.webhook.update.mockImplementation(async ({ data }) =>
        makeWebhook({ secret: data.secret }),
      );

      await service.update(COMPANY_ID, 'wh-1', { secret: 'new-secret' });

      const persisted = mockedPrisma.webhook.update.mock.calls[0][0].data.secret;
      expect(isEncryptedWebhookSecret(persisted)).toBe(true);
      expect(decryptJson<string>(persisted)).toBe('new-secret');
    });

    it('never re-encrypts an already-encrypted secret on an update that does not touch it', async () => {
      const alreadyEncrypted = encryptJson('untouched-secret');
      mockedPrisma.webhook.findFirst.mockResolvedValue(makeWebhook({ secret: alreadyEncrypted }));
      mockedPrisma.company.findUniqueOrThrow.mockResolvedValue(COMPANY_ROW);
      mockedPrisma.webhook.update.mockImplementation(async ({ data }) =>
        makeWebhook({ secret: data.secret }),
      );

      await service.update(COMPANY_ID, 'wh-1', { url: 'https://8.8.8.8/other' });

      const persisted = mockedPrisma.webhook.update.mock.calls[0][0].data.secret;
      // Byte-for-byte identical ciphertext: passed through, not decrypted and re-encrypted.
      expect(persisted).toBe(alreadyEncrypted);
      expect(decryptJson<string>(persisted)).toBe('untouched-secret');
    });
  });

  describe('send — decrypts before signing', () => {
    afterEach(() => vi.restoreAllMocks());

    it('signs with the decrypted secret, not the stored ciphertext', async () => {
      const plainSecret = 'signing-secret';
      const encrypted = encryptJson(plainSecret);
      let capturedBody = '';
      let capturedSignature: string | null = null;
      vi.spyOn(global, 'fetch').mockImplementation(async (_url, init: any) => {
        capturedBody = init.body;
        capturedSignature = init.headers['X-Webhook-Signature'] ?? null;
        return { ok: true } as Response;
      });
      const webhook = makeWebhook({ url: 'https://8.8.8.8/hook', secret: encrypted });

      await service.sendOne(webhook, WebhookEvent.WEBHOOK_CREATED, { company: COMPANY_ROW });

      const expected = createHmac('sha256', plainSecret).update(capturedBody).digest('hex');
      expect(capturedSignature).toBe(expected);
    });

    it('still signs correctly with a legacy plaintext secret (pre-migration row)', async () => {
      let capturedSignature: string | null = null;
      let capturedBody = '';
      vi.spyOn(global, 'fetch').mockImplementation(async (_url, init: any) => {
        capturedBody = init.body;
        capturedSignature = init.headers['X-Webhook-Signature'] ?? null;
        return { ok: true } as Response;
      });
      const webhook = makeWebhook({ url: 'https://8.8.8.8/hook', secret: 'legacy-plaintext-secret' });

      await service.sendOne(webhook, WebhookEvent.WEBHOOK_CREATED, { company: COMPANY_ROW });

      const expected = createHmac('sha256', 'legacy-plaintext-secret').update(capturedBody).digest('hex');
      expect(capturedSignature).toBe(expected);
    });

    it('sends unsigned rather than crash when an encrypted secret cannot be decrypted (wrong/rotated key)', async () => {
      const encryptedUnderAnotherKey = encryptJson('some-secret'); // still valid shape, just simulate corruption below
      const corrupted = encryptedUnderAnotherKey.replace('"ct":"', '"ct":"XX');
      vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);
      const webhook = makeWebhook({ url: 'https://8.8.8.8/hook', secret: corrupted });

      const result = await service.sendOne(webhook, WebhookEvent.WEBHOOK_CREATED, { company: COMPANY_ROW });

      expect(result).toBe(true); // delivery still happens...
      const opts = (global.fetch as Mock).mock.calls[0][1];
      expect(opts.headers['X-Webhook-Signature']).toBeUndefined(); // ...just without a (garbled) signature
    });
  });
});
