/**
 * ChannelCredentialsService in isolation: Prisma is mocked, so this proves the service's own logic
 * (encryption round trip, what a GET may carry, the single-active-environment invariant) without a
 * real database. The encryption key is a fixed test value, so the real AES-256-GCM is exercised.
 */

import { vi, type Mock } from 'vitest';

process.env.CREDENTIALS_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

import { ServiceUnavailableException } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';
import { resolveB2gRoutingRule } from '@/modules/documents/b2g-routing/b2g-routing';
import { encryptJson } from '@/utils/secret-crypto';
import { ChannelEnvironment } from '../../../../prisma/generated/prisma/client';
import { ALL_REPORTING_OBLIGATION_FILES } from '@/modules/documents/reporting/data/all';
import { defaultReportingObligationCatalogV2 } from '@/modules/documents/reporting/obligation-catalog';
import { ChannelCredentialsService } from './channels.service';

// `legalChannels()`'s "automatic" flag reads the database-backed B2G rule, never the in-memory
// catalogue, so it is mocked wholesale here.
vi.mock('@/modules/documents/b2g-routing/b2g-routing', () => ({
  resolveB2gRoutingRule: vi.fn(),
}));
const mockedResolveB2gRoutingRule = resolveB2gRoutingRule as unknown as Mock;

vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    companyChannelConfig: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    company: { findUnique: vi.fn() },
  },
}));

const mockedPrisma = prisma as unknown as {
  companyChannelConfig: {
    findUnique: Mock;
    findMany: Mock;
    upsert: Mock;
    update: Mock;
    updateMany: Mock;
    deleteMany: Mock;
  };
  company: { findUnique: Mock };
};

describe('ChannelCredentialsService', () => {
  let service: ChannelCredentialsService;

  beforeEach(() => {
    vi.clearAllMocks();
    mockedResolveB2gRoutingRule.mockResolvedValue(undefined);
    service = new ChannelCredentialsService();
  });

  describe('upsertChannelConfig → resolve — the encryption round-trip', () => {
    it('encrypts on write, decrypts back to the EXACT same config on resolve()', async () => {
      const plainConfig = {
        baseUrl: 'https://api.superpdp.tech',
        clientId: 'id-1',
        clientSecret: 'shh-secret',
      };
      let storedEncrypted = '';

      mockedPrisma.companyChannelConfig.updateMany.mockResolvedValue({ count: 0 });
      mockedPrisma.companyChannelConfig.upsert.mockImplementation(async ({ create }) => {
        storedEncrypted = create.config;
        return {
          id: 'row-1',
          companyId: 'company-1',
          channel: create.channel,
          providerId: create.providerId,
          environment: create.environment,
          config: create.config,
          isActive: create.isActive,
        };
      });

      const status = await service.upsertChannelConfig('company-1', 'pdp', { config: plainConfig });

      // The RETURN VALUE of upsert is status-only — see the next describe block for the dedicated
      // proof; asserted again here in passing because a round-trip test that leaked the secret in
      // its own immediate response would be trivially misleading.
      expect(status).toEqual({
        providerId: 'pdp',
        channel: 'PDP',
        environment: ChannelEnvironment.TEST,
        isActive: true,
      });

      // What actually reached Prisma is CIPHERTEXT, never the plaintext secret verbatim.
      expect(storedEncrypted).not.toContain('shh-secret');
      expect(storedEncrypted).not.toEqual(JSON.stringify(plainConfig));

      // resolve() reads that SAME ciphertext back and decrypts it to the exact original object.
      mockedPrisma.companyChannelConfig.findUnique.mockResolvedValue({
        id: 'row-1',
        companyId: 'company-1',
        channel: 'PDP',
        providerId: 'pdp',
        environment: ChannelEnvironment.TEST,
        config: storedEncrypted,
        isActive: true,
      });

      const resolved = await service.resolve('company-1', 'pdp', 'TEST');
      expect(resolved).toEqual({
        providerId: 'pdp',
        channel: 'PDP',
        environment: ChannelEnvironment.TEST,
        config: plainConfig,
        isActive: true,
      });
    });

    it('resolve() returns null — never throws — for a row nobody ever created', async () => {
      mockedPrisma.companyChannelConfig.findUnique.mockResolvedValue(null);
      await expect(service.resolve('company-1', 'pdp', 'TEST')).resolves.toBeNull();
    });

    it('resolve() returns null for an INACTIVE row — a disconnect must never resolve', async () => {
      mockedPrisma.companyChannelConfig.findUnique.mockResolvedValue({
        id: 'row-1',
        companyId: 'company-1',
        channel: 'PDP',
        providerId: 'pdp',
        environment: ChannelEnvironment.TEST,
        config: 'irrelevant',
        isActive: false,
      });
      await expect(service.resolve('company-1', 'pdp', 'TEST')).resolves.toBeNull();
    });

    it('resolve()/resolveActive() are unavailable (not a crash) when the encryption key is absent', async () => {
      const previous = process.env.CREDENTIALS_ENCRYPTION_KEY;
      delete process.env.CREDENTIALS_ENCRYPTION_KEY;
      try {
        await expect(service.resolve('company-1', 'pdp', 'TEST')).resolves.toBeNull();
        await expect(service.resolveActive('company-1', 'pdp')).resolves.toBeNull();
        expect(mockedPrisma.companyChannelConfig.findUnique).not.toHaveBeenCalled();
      } finally {
        process.env.CREDENTIALS_ENCRYPTION_KEY = previous;
      }
    });
  });

  describe('resolveActive() — "exactly one active environment" invariant', () => {
    it('returns null when nothing is active', async () => {
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([]);
      await expect(service.resolveActive('company-1', 'pdp')).resolves.toBeNull();
    });

    it('refuses (null, never a guess) when more than one environment is somehow active at once', async () => {
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'a',
          companyId: 'company-1',
          channel: 'PDP',
          providerId: 'pdp',
          environment: 'TEST',
          config: '{}',
          isActive: true,
        },
        {
          id: 'b',
          companyId: 'company-1',
          channel: 'PDP',
          providerId: 'pdp',
          environment: 'PROD',
          config: '{}',
          isActive: true,
        },
      ]);
      await expect(service.resolveActive('company-1', 'pdp')).resolves.toBeNull();
    });

    it('upsertChannelConfig deactivates any OTHER environment when activating a new one — never two active', async () => {
      mockedPrisma.companyChannelConfig.updateMany.mockResolvedValue({ count: 1 });
      mockedPrisma.companyChannelConfig.upsert.mockResolvedValue({
        id: 'row-2',
        companyId: 'company-1',
        channel: 'PDP',
        providerId: 'pdp',
        environment: ChannelEnvironment.PROD,
        config: 'cipher',
        isActive: true,
      });

      await service.upsertChannelConfig('company-1', 'pdp', {
        environment: 'PROD',
        config: { baseUrl: 'x', clientId: 'y', clientSecret: 'z' },
      });

      expect(mockedPrisma.companyChannelConfig.updateMany).toHaveBeenCalledWith({
        where: {
          companyId: 'company-1',
          providerId: 'pdp',
          environment: { not: ChannelEnvironment.PROD },
          isActive: true,
        },
        data: { isActive: false },
      });
    });
  });

  describe('listCompanyChannels() — the GET the settings screen calls: STATUS ONLY', () => {
    it('never returns a "config" field, and never contains the secret value anywhere in its output', async () => {
      const secretMarker = 'THIS-MUST-NEVER-LEAK-be3f9c';
      const encrypted = encryptJson({
        baseUrl: 'https://api.superpdp.tech',
        clientId: 'id-1',
        clientSecret: secretMarker,
      });
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'PDP',
          providerId: 'pdp',
          environment: ChannelEnvironment.TEST,
          config: encrypted,
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');

      expect(rows).toEqual([
        {
          providerId: 'pdp',
          channel: 'PDP',
          environment: ChannelEnvironment.TEST,
          isActive: true,
          // "pdp" resolves from its one catalogued operator without decrypting `config`.
          operatorId: 'superpdp',
        },
      ]);
      for (const row of rows) {
        expect(Object.keys(row)).not.toContain('config');
      }
      // Mutation proof: the secret must not appear anywhere in the serialized response.
      expect(JSON.stringify(rows)).not.toContain(secretMarker);
      expect(JSON.stringify(rows)).not.toContain(encrypted);
    });

    // The configured operator per channel, resolved server-side.
    it('resolves "operatorId" for a provider with its own dedicated transport (no ambiguity, no decrypt needed)', async () => {
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'ACUBE',
          providerId: 'acube',
          environment: ChannelEnvironment.TEST,
          config: encryptJson({ email: 'a@b.com', password: 'x' }),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].operatorId).toBe('acube');
    });

    it('resolves "operatorId" to null for a provider this catalogue has no operator for', async () => {
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'EMAIL',
          providerId: 'email',
          environment: ChannelEnvironment.TEST,
          config: encryptJson({}),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].operatorId).toBeNull();
    });
  });

  describe('suggestedChannels() — reads the country file, never a hard-coded country check', () => {
    // France mandates pdp in the shipped data file, so the test proves the service passes the mandate
    // fields through unmassaged.
    it("a French company's channel policy is pdp, MANDATED from 2026-09-01, with legal provenance", async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      const facts = await service.suggestedChannels('company-1');
      expect(facts).toEqual([
        expect.objectContaining({
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          provenance: expect.objectContaining({ kind: 'legal' }),
        }),
      ]);
    });

    it('a French SME that is not a member of a VAT group sees pdp mandated from 2027-09-01 only, and not yet in force', async () => {
      vi.useFakeTimers({ now: new Date('2026-10-25T12:00:00Z'), toFake: ['Date'] });
      try {
        mockedPrisma.company.findUnique.mockResolvedValue({
          country: 'France',
          countryCode: 'FR',
          reportingProfile: { sizeCategory: 'SME', vatGroupMember: 'NOT_MEMBER' },
        });
        const facts = await service.suggestedChannels('company-1');
        expect(facts).toEqual([
          expect.objectContaining({ providerId: 'pdp', mandatedFrom: '2027-09-01', effectiveNow: false }),
        ]);
        const { banner, channels } = await service.legalChannels('company-1');
        expect(banner).toMatchObject({
          legalChannelId: 'pdp',
          mandatedFrom: '2027-09-01',
          effectiveNow: false,
        });
        expect(channels.find((channel) => channel.id === 'pdp')).toMatchObject({
          mandatedFrom: '2027-09-01',
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it('a French SME that is a member of a VAT group sees pdp mandated from 2026-09-01, already in force', async () => {
      vi.useFakeTimers({ now: new Date('2026-10-25T12:00:00Z'), toFake: ['Date'] });
      try {
        mockedPrisma.company.findUnique.mockResolvedValue({
          country: 'France',
          countryCode: 'FR',
          reportingProfile: { sizeCategory: 'SME', vatGroupMember: 'MEMBER' },
        });
        const facts = await service.suggestedChannels('company-1');
        expect(facts).toEqual([
          expect.objectContaining({ providerId: 'pdp', mandatedFrom: '2026-09-01', effectiveNow: true }),
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a French SME that has not answered the VAT group question is treated as a member and sees 2026-09-01', async () => {
      vi.useFakeTimers({ now: new Date('2026-10-25T12:00:00Z'), toFake: ['Date'] });
      try {
        mockedPrisma.company.findUnique.mockResolvedValue({
          country: 'France',
          countryCode: 'FR',
          reportingProfile: { sizeCategory: 'SME' },
        });
        const facts = await service.suggestedChannels('company-1');
        expect(facts).toEqual([
          expect.objectContaining({ providerId: 'pdp', mandatedFrom: '2026-09-01', effectiveNow: true }),
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ['2026-12-31T12:00:00Z', false],
      ['2027-01-01T12:00:00Z', true],
    ])(
      "a Polish company's ksef channel is mandated from 2027-01-01 (today: %s)",
      async (now, effectiveNow) => {
        vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
        try {
          mockedPrisma.company.findUnique.mockResolvedValue({ country: 'Poland', countryCode: 'PL' });
          const facts = await service.suggestedChannels('company-1');
          expect(facts).toEqual([
            expect.objectContaining({
              providerId: 'ksef',
              requirement: 'mandated',
              mandatedFrom: '2027-01-01',
              effectiveNow,
            }),
          ]);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it('a company whose country has no policy file gets an empty list, not a guess', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'United States', countryCode: 'US' });
      await expect(service.suggestedChannels('company-1')).resolves.toEqual([]);
    });
  });

  // A declaration is not a transport hint: it reads the shipped reporting files, never a hard-coded
  // country check.
  describe('reportingObligations() — reads the country file, never a hard-coded country check', () => {
    // The shipped catalogue has no reporting obligation for these two countries, so the service must
    // read the real file rather than guess.
    it('a Hungarian or Greek company has no reporting obligation any more — the shipped catalog is now empty', async () => {
      for (const [country, countryCode] of [
        ['Hungary', 'HU'],
        ['Greece', 'GR'],
      ] as const) {
        mockedPrisma.company.findUnique.mockResolvedValue({ country, countryCode });
        await expect(service.reportingObligations('company-1')).resolves.toEqual([]);
      }
    });

    // fr.json ships six reporting facts and this settings read returns them unfiltered, unlike the
    // send-time trigger, which classifies the scoped ones against the operation.
    it("a French company's reporting obligations reflect the real fr.json facts — not a hard-coded empty guess", async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      const facts = await service.reportingObligations('company-1');
      const legalInvoiceFact = (providerId: string) =>
        expect.objectContaining({
          providerId,
          appliesTo: 'invoice',
          provenance: expect.objectContaining({ kind: 'legal' }),
        });
      expect(facts).toEqual([
        legalInvoiceFact('pdp'),
        ...Array.from({ length: 5 }, () => legalInvoiceFact('fr-pa')),
      ]);
    });
  });

  // The settings screen lists one row per obligation, document type and channel, in catalog order,
  // each with its obligation's own legal provenance. Pinned on the shipped files.
  describe('reportingObligations(): one row per obligation, document type and channel', () => {
    it.each([
      [
        'FR',
        [
          { providerId: 'pdp', platformId: 'fr-pa', appliesTo: 'invoice' },
          { providerId: 'fr-pa', platformId: 'fr-pa', appliesTo: 'invoice' },
          { providerId: 'fr-pa', platformId: 'fr-pa', appliesTo: 'invoice' },
          { providerId: 'fr-pa', platformId: 'fr-pa', appliesTo: 'invoice' },
          { providerId: 'fr-pa', platformId: 'fr-pa', appliesTo: 'invoice' },
          { providerId: 'fr-pa', platformId: 'fr-pa', appliesTo: 'invoice' },
        ],
      ],
      [
        'PT',
        [
          { providerId: 'pt-at', platformId: 'pt-at', appliesTo: 'invoice' },
          { providerId: 'pt-at', platformId: 'pt-at', appliesTo: 'credit-note' },
        ],
      ],
    ])('%s: same rows, same order, legal provenance', async (countryCode, expected) => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: countryCode, countryCode });
      const rows = await service.reportingObligations('company-1');
      expect(
        rows.map(({ providerId, platformId, appliesTo }) => ({ providerId, platformId, appliesTo })),
      ).toEqual(expected);
      for (const row of rows) expect(row.provenance.kind).toBe('legal');
    });
  });

  // The settings card says what each declaration covers and when it happens: every row carries its
  // obligation's id, kind, trigger, who discharges it and, for a periodic one, its period.
  describe('reportingObligations(): each row carries its v2 obligation facts', () => {
    it.each(ALL_REPORTING_OBLIGATION_FILES.map((file) => file.countryCode.toUpperCase()))(
      '%s: id, kind, trigger, discharger and period come from the obligation',
      async (countryCode) => {
        mockedPrisma.company.findUnique.mockResolvedValue({ country: countryCode, countryCode });
        const expected = defaultReportingObligationCatalogV2
          .obligationsFor(countryCode)
          .flatMap((obligation) =>
            obligation.scope.documentTypes.flatMap(() =>
              obligation.channels.map((channel) => ({
                obligationId: obligation.id,
                kind: obligation.kind,
                trigger: obligation.trigger,
                dischargedBy: channel.dischargedBy,
                period:
                  obligation.timing && 'period' in obligation.timing ? obligation.timing.period : undefined,
              })),
            ),
          );
        const rows = await service.reportingObligations('company-1');
        expect(
          rows.map(({ obligationId, kind, trigger, dischargedBy, period }) => ({
            obligationId,
            kind,
            trigger,
            dischargedBy,
            period,
          })),
        ).toEqual(expected);
      },
    );

    it('a French company sees each payment declaration as its own row, triggered by the payment', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      const rows = await service.reportingObligations('company-1');
      expect(rows.map((row) => row.trigger)).toEqual([
        'sent',
        'sent',
        'payment',
        'payment',
        'sent',
        'payment',
      ]);
      expect(rows.map((row) => row.dischargedBy)).toEqual([
        'transport',
        'provider',
        'provider',
        'provider',
        'provider',
        'provider',
      ]);
    });

    it('a French company sees one accredited platform: the transport row is shown under "fr-pa"', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      const rows = await service.reportingObligations('company-1');
      expect(rows.map((row) => row.providerId)).toEqual(['pdp', 'fr-pa', 'fr-pa', 'fr-pa', 'fr-pa', 'fr-pa']);
      expect(new Set(rows.map((row) => row.platformId))).toEqual(new Set(['fr-pa']));
    });

    it('a Portuguese company keeps its provider as its platform', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'Portugal', countryCode: 'PT' });
      const rows = await service.reportingObligations('company-1');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.platformId === row.providerId)).toBe(true);
    });
  });

  describe('deleteChannelConfig() — disconnect', () => {
    it('reports deleted:true when a row actually existed', async () => {
      mockedPrisma.companyChannelConfig.deleteMany.mockResolvedValue({ count: 1 });
      await expect(service.deleteChannelConfig('company-1', 'pdp')).resolves.toEqual({ deleted: true });
    });

    it('reports deleted:false — not an error — when there was nothing to disconnect', async () => {
      mockedPrisma.companyChannelConfig.deleteMany.mockResolvedValue({ count: 0 });
      await expect(service.deleteChannelConfig('company-1', 'pdp')).resolves.toEqual({ deleted: false });
    });
  });

  describe('upsertChannelConfig() — encryption unavailable', () => {
    it('throws ServiceUnavailableException rather than saving a secret in the clear', async () => {
      const previous = process.env.CREDENTIALS_ENCRYPTION_KEY;
      delete process.env.CREDENTIALS_ENCRYPTION_KEY;
      try {
        await expect(
          service.upsertChannelConfig('company-1', 'pdp', { config: { clientSecret: 'x' } }),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(mockedPrisma.companyChannelConfig.upsert).not.toHaveBeenCalled();
      } finally {
        process.env.CREDENTIALS_ENCRYPTION_KEY = previous;
      }
    });
  });

  // The legal-channel nav and banner read the real shipped catalogues, never fixtures.
  describe('legalChannels() - the settings screen level-1 nav + banner verdict', () => {
    it('discovers exactly the DELIVERY legal channels (excludes the pt-at declaration, which never emits)', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'Germany', countryCode: 'DE' });
      const { channels } = await service.legalChannels('company-1');
      // "peppol" is included: Billit's Belgian offering emits, so the channel is genuinely
      // connectable even though no shipped policy file names Belgium today.
      expect(channels.map((c) => c.id)).toEqual(['chorus-pro', 'ksef', 'pdp', 'peppol', 'sdi']);
    });

    it("a French company: pdp is MANDATED and lawful, chorus-pro is AUTOMATIC (b2g) and lawful, sdi is locked and says it is Italy's own mandate", async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      mockedResolveB2gRoutingRule.mockResolvedValue({ transportId: 'chorus-pro' });

      const { banner, channels } = await service.legalChannels('company-1');

      expect(banner).toEqual(
        expect.objectContaining({
          countryCode: 'FR',
          tone: 'mandated',
          legalChannelId: 'pdp',
          mandatedFrom: '2026-09-01',
        }),
      );

      const byId = Object.fromEntries(channels.map((c) => [c.id, c]));
      expect(byId.pdp).toEqual(
        expect.objectContaining({
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          automatic: false,
          lawful: true,
        }),
      );
      expect(byId['chorus-pro']).toEqual(
        expect.objectContaining({ requirement: undefined, automatic: true, lawful: true }),
      );
      expect(byId.sdi).toEqual(
        expect.objectContaining({
          requirement: undefined,
          automatic: false,
          lawful: false,
          mandatedElsewhere: [{ countryCode: 'IT', requirement: 'mandated' }],
        }),
      );
      expect(byId.ksef).toEqual(
        expect.objectContaining({
          lawful: false,
          mandatedElsewhere: [{ countryCode: 'PL', requirement: 'mandated' }],
        }),
      );
    });

    it('a German company: no legal channel is home, banner tone is "none" (facts: [], never an empty screen)', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'Germany', countryCode: 'DE' });

      const { banner, channels } = await service.legalChannels('company-1');

      expect(banner).toEqual(
        expect.objectContaining({ countryCode: 'DE', tone: 'none', legalChannelId: undefined }),
      );
      const byId = Object.fromEntries(channels.map((c) => [c.id, c]));
      // Germany enforces no domestic mandate, so a channel no other country claims (Peppol) is lawful;
      // pdp/sdi/ksef and chorus-pro stay locked, each belonging to a specific country.
      expect(byId.peppol.lawful).toBe(true);
      expect(byId.pdp.lawful).toBe(false);
      expect(byId.sdi.lawful).toBe(false);
      expect(byId.ksef.lawful).toBe(false);
      expect(byId['chorus-pro'].lawful).toBe(false);

      // chorus-pro carries no policy fact, so only `automaticElsewhere` can tell France's own portal
      // apart from a cross-border network.
      expect(byId['chorus-pro'].mandatedElsewhere).toEqual([]);
      expect(byId['chorus-pro'].automaticElsewhere).toEqual(['FR']);
      // Peppol has neither a channel-policy fact NOR a b2g-routing fact anywhere - genuinely homeless.
      expect(byId.peppol.mandatedElsewhere).toEqual([]);
      expect(byId.peppol.automaticElsewhere).toEqual([]);
    });

    it.each([
      ['2026-12-31T12:00:00Z', false],
      ['2027-01-01T12:00:00Z', true],
    ])(
      'a Polish company: ksef is home and mandated from 2027-01-01 (today: %s)',
      async (now, effectiveNow) => {
        vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
        try {
          mockedPrisma.company.findUnique.mockResolvedValue({ country: 'Poland', countryCode: 'PL' });

          const { banner, channels } = await service.legalChannels('company-1');

          expect(banner).toEqual(
            expect.objectContaining({
              countryCode: 'PL',
              tone: 'mandated',
              legalChannelId: 'ksef',
              mandatedFrom: '2027-01-01',
              effectiveNow,
            }),
          );
          const ksef = channels.find((c) => c.id === 'ksef');
          expect(ksef).toEqual(expect.objectContaining({ requirement: 'mandated', lawful: true }));

          // The settings tone and `lawful` follow `requirement`, not the date: Peppol is already locked.
          const peppol = channels.find((c) => c.id === 'peppol');
          expect(peppol?.lawful).toBe(false);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it("a French company: PDP (this country's own mandate) is listed FIRST, chorus-pro (automatic) right after it - never Chorus Pro first (owner review of #527)", async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      mockedResolveB2gRoutingRule.mockResolvedValue({ transportId: 'chorus-pro' });

      const { channels } = await service.legalChannels('company-1');

      expect(channels.map((c) => c.id)).toEqual(['pdp', 'chorus-pro', 'ksef', 'peppol', 'sdi']);
    });

    it("an Italian company: SdI (this country's own mandate) is listed FIRST", async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'Italy', countryCode: 'IT' });

      const { channels } = await service.legalChannels('company-1');

      expect(channels[0].id).toBe('sdi');
    });

    it('a company whose country cannot be resolved gets an honest "none" banner, never a guess', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: '', countryCode: null });
      const { banner } = await service.legalChannels('company-1');
      expect(banner).toEqual({ countryCode: undefined, tone: 'none', legalChannelId: undefined });
    });
  });

  describe('listCompanyChannels() - blockedBySend (issue #527)', () => {
    it("a connected channel that is NOT the country's current mandate is flagged blockedBySend", async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'ACUBE',
          providerId: 'acube',
          environment: ChannelEnvironment.PROD,
          config: encryptJson({ email: 'a@b.com', password: 'x' }),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].blockedBySend).toBe(true);
    });

    it('the mandated channel itself is never flagged blockedBySend', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'PDP',
          providerId: 'pdp',
          environment: ChannelEnvironment.PROD,
          config: encryptJson({ baseUrl: 'https://api.superpdp.tech', clientId: 'x', clientSecret: 'y' }),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].blockedBySend).toBe(false);
    });

    it('a connected operator implementing the SAME legal channel as the mandate (Iopole for "pdp") is never blockedBySend, even though its own transport id differs', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'IOPOLE',
          providerId: 'iopole',
          environment: ChannelEnvironment.PROD,
          config: encryptJson({ clientId: 'x@example.com', clientSecret: 'y', customerId: 'z' }),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].blockedBySend).toBe(false);
    });

    it('a connected Billit is blockedBySend for France: its "pdp" offering does not emit', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'BILLIT',
          providerId: 'billit',
          environment: ChannelEnvironment.PROD,
          config: encryptJson({ baseUrl: 'https://api.billit.be/v1', apiKey: 'x', partyId: '1' }),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].blockedBySend).toBe(true);
    });

    it('a channel this company\'s own B2G routing selects automatically ("chorus-pro" for France) is never blockedBySend, even though it never satisfies the "pdp" mandate either', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      mockedResolveB2gRoutingRule.mockResolvedValue({ transportId: 'chorus-pro' });
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'CHORUS-PRO',
          providerId: 'chorus-pro',
          environment: ChannelEnvironment.PROD,
          config: encryptJson({
            clientId: 'x',
            clientSecret: 'y',
            technicalAccountLogin: 'TECH_1_x@cpro.fr',
            technicalAccountPassword: 'z',
          }),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].blockedBySend).toBe(false);
    });

    it('a connected channel for a country with NO active mandate is never flagged blockedBySend', async () => {
      mockedPrisma.company.findUnique.mockResolvedValue({ country: 'Germany', countryCode: 'DE' });
      mockedPrisma.companyChannelConfig.findMany.mockResolvedValue([
        {
          id: 'row-1',
          companyId: 'company-1',
          channel: 'ACUBE',
          providerId: 'acube',
          environment: ChannelEnvironment.PROD,
          config: encryptJson({ email: 'a@b.com', password: 'x' }),
          isActive: true,
        },
      ]);

      const rows = await service.listCompanyChannels('company-1');
      expect(rows[0].blockedBySend).toBeUndefined();
    });
  });
});
