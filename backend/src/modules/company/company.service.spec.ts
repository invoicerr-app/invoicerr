/**
 * `CompanyService` constructed DIRECTLY (never `CompanyModule` — same reason
 * `clients.vat-validation.spec.ts` gives for `ClientsService`), real Prisma against whatever
 * `DATABASE_URL` this test run resolves ("invoicerr_dev" in this repo's own dev setup — see
 * `.env`; jest never loads `.env.test`).
 *
 * Covers the mass-assignment close: with no runtime request validation, `data: { ...rest }` would write
 * any key the caller named, `numberFormats` included, which holds the frozen running series and must
 * never be rewritten. These tests prove only the allow-list is written and that `updateNumberFormat`
 * refuses every change.
 */

import { vi, type Mock } from 'vitest';

vi.mock('../webhooks/webhook-dispatcher.service', () => ({
  WebhookDispatcherService: vi.fn(),
}));

vi.mock('@/modules/documents/reporting/profile-sync', () => ({
  syncDeclaredCompanyProfile: vi.fn().mockResolvedValue(undefined),
}));

import { randomUUID } from 'node:crypto';

import { BadRequestException, MethodNotAllowedException } from '@nestjs/common';
import { CompanyService } from './company.service';
import { syncDeclaredCompanyProfile } from '@/modules/documents/reporting/profile-sync';
import { WebhookDispatcherService } from '../webhooks/webhook-dispatcher.service';
import { getSeatsView } from '@/modules/billing/seats-view';
import prisma from '@/prisma/prisma.service';

const fakeWebhookDispatcher = {
  dispatch: vi.fn().mockResolvedValue(undefined),
} as unknown as WebhookDispatcherService;

async function createTestCompany(numberFormats?: Record<string, string>) {
  return prisma.company.create({
    data: {
      name: 'Mass Assignment Co',
      foundedAt: new Date('2020-01-01'),
      address: '1 rue de Test',
      postalCode: '75000',
      city: 'Paris',
      country: 'France',
      countryCode: 'FR',
      phone: '+33100000000',
      email: `company-service-spec-${Date.now()}-${Math.random()}@example.com`,
      numberFormats: numberFormats ?? undefined,
    },
  });
}

describe('CompanyService — mass-assignment allow-list', () => {
  let service: CompanyService;

  beforeAll(() => {
    service = new CompanyService(fakeWebhookDispatcher);
  });

  it('writes an allow-listed field normally — the fix does not break ordinary edits', async () => {
    const company = await createTestCompany();
    try {
      const updated = await service.editCompanyInfo(company.id, {
        name: 'Renamed Co',
        currency: 'EUR',
        country: 'France',
      } as never);
      expect(updated.name).toBe('Renamed Co');
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });

  it('ignores `id` in the body instead of moving this record to a different primary key', async () => {
    const company = await createTestCompany();
    try {
      await service.editCompanyInfo(company.id, {
        name: 'Still Me',
        currency: 'EUR',
        country: 'France',
        id: 'some-other-company-id',
      } as never);

      // If `id` had been written, this row would no longer exist under its OWN id.
      const row = await prisma.company.findUnique({ where: { id: company.id } });
      expect(row).not.toBeNull();
      expect(row?.id).toBe(company.id);
      expect(await prisma.company.findUnique({ where: { id: 'some-other-company-id' } })).toBeNull();
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });

  it('ignores `createdAt` in the body — a column outside the allow-list, not merely unvalidated', async () => {
    const company = await createTestCompany();
    const spoofedDate = new Date('1999-01-01');
    try {
      await service.editCompanyInfo(company.id, {
        name: 'Still Me',
        currency: 'EUR',
        country: 'France',
        createdAt: spoofedDate,
      } as never);

      const row = await prisma.company.findUniqueOrThrow({ where: { id: company.id } });
      expect(row.createdAt.getTime()).not.toBe(spoofedDate.getTime());
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });

  it(
    '`numberFormats` in the body is IGNORED, not written: POST /api/company/info must never be a ' +
      "door to the company's running series",
    async () => {
      const company = await createTestCompany({ invoice: 'FT {year}/{number:4}' });
      try {
        await service.editCompanyInfo(company.id, {
          name: 'Still Me',
          currency: 'EUR',
          country: 'France',
          // A running series is frozen: nothing a caller sends may replace it.
          numberFormats: { invoice: 'NOPE', quote: 'ALSO-NOPE' },
        } as never);

        const row = await prisma.company.findUnique({ where: { id: company.id } });
        expect(row?.numberFormats).toEqual({ invoice: 'FT {year}/{number:4}' });
      } finally {
        await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
      }
    },
  );

  it('issue #496: updateNumberFormat refuses every change (405) and writes nothing', async () => {
    const company = await createTestCompany({ invoice: 'FT {year}/{number:4}' });
    try {
      expect(() => service.updateNumberFormat()).toThrow(MethodNotAllowedException);
      expect(() => service.updateNumberFormat()).toThrow(/can no longer be changed/);

      const row = await prisma.company.findUnique({ where: { id: company.id } });
      expect(row?.numberFormats).toEqual({ invoice: 'FT {year}/{number:4}' });
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });

  it('issue #496: getNumberFormats shows the country format, its constraints, and the next number from the real counter', async () => {
    const company = await createTestCompany({ 'credit-note': 'CREDIT-NOTE-{year}-{number:4}' });
    try {
      await prisma.company.update({
        where: { id: company.id },
        data: { country: 'Italy', countryCode: 'IT' },
      });
      await prisma.documentNumberSequence.create({
        data: { companyId: company.id, typeId: 'credit-note', nextNumber: 6 },
      });

      const result = await service.getNumberFormats(company.id);

      expect(result.countryCode).toBe('IT');
      const creditNote = result.formats.find((f) => f.typeId === 'credit-note');
      // The old default breaks FatturaPA's 20 characters, so the country format takes over - and the
      // counter goes on at 6, never back to 1.
      expect(creditNote).toMatchObject({
        pattern: 'CN-{year}-{number:4}',
        source: 'country-policy',
        nextNumber: 6,
        nextDisplayNumber: `CN-${new Date().getFullYear()}-0006`,
      });
      expect(creditNote?.supersededRunningSeries?.pattern).toBe('CREDIT-NOTE-{year}-{number:4}');
      expect(creditNote?.constraints.map((c) => c.id)).toContain('it-fatturapa-numero-string20');
      expect(result.formats.find((f) => f.typeId === 'invoice')).toMatchObject({
        pattern: 'INVOICE-{year}-{number:4}',
        nextNumber: 1,
      });
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });
});

/**
 * `getCompanyInfo` exposes the country's own `documentValidationCode` fact instead of letting the
 * frontend derive Portugal-only behaviour from the country fields.
 */
describe('CompanyService#getCompanyInfo - issue #603: documentValidationCode', () => {
  let service: CompanyService;

  beforeAll(() => {
    service = new CompanyService(fakeWebhookDispatcher);
  });

  it('a Portuguese company gets { scheme: "ATCUD" }', async () => {
    const company = await createTestCompany();
    try {
      await prisma.company.update({
        where: { id: company.id },
        data: { country: 'Portugal', countryCode: 'PT' },
      });
      const info = await service.getCompanyInfo(company.id);
      expect(info?.documentValidationCode).toMatchObject({ scheme: 'ATCUD' });
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });

  it('a French company gets null - no validation-code scheme declared', async () => {
    const company = await createTestCompany();
    try {
      const info = await service.getCompanyInfo(company.id);
      expect(info?.documentValidationCode).toBeNull();
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });
});

describe('CompanyService - the company profile its country asks for', () => {
  let service: CompanyService;

  beforeAll(() => {
    service = new CompanyService(fakeWebhookDispatcher);
  });

  async function withCompany(test: (companyId: string) => Promise<void>) {
    const company = await createTestCompany();
    try {
      await test(company.id);
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  }

  const edit = (companyId: string, changes: Record<string, unknown>) =>
    service.editCompanyInfo(companyId, {
      name: 'Profile Co',
      currency: 'EUR',
      country: 'France',
      ...changes,
    } as never);

  it('a French company is asked its size category and its VAT options, with the regime derived', async () => {
    await withCompany(async (companyId) => {
      const info = await service.getCompanyInfo(companyId);
      const attributes = info?.companyProfileAttributes ?? [];

      expect(attributes.map((attribute) => attribute.key)).toEqual([
        'sizeCategory',
        'vatRegime',
        'vatDebitsOption',
        'vatGroupMember',
      ]);
      expect(attributes[0].values.map((value) => value.value)).toEqual(['LARGE', 'MID', 'SME', 'MICRO']);
      expect(attributes[1].derived).toEqual({
        source: 'exemptVat',
        whenTrue: 'FRANCHISE',
      });
      expect(attributes[1].values.map((value) => value.value)).toEqual([
        'FRANCHISE',
        'REAL_MONTHLY',
        'REAL_QUARTERLY',
      ]);
      expect(attributes[2].askedWhen).toEqual({
        vatRegime: ['REAL_MONTHLY', 'REAL_QUARTERLY'],
      });
      expect(attributes[3].values.map((value) => value.value)).toEqual(['MEMBER', 'NOT_MEMBER']);
      expect(attributes[3].labelKey).toBe('settings.company.profile.attributes.vatGroupMember.label');
      expect(attributes[3].helpTextKey).toBe('settings.company.profile.attributes.vatGroupMember.help');
      expect(attributes[3].values.map((value) => value.labelKey)).toEqual([
        'settings.company.profile.attributes.vatGroupMember.options.MEMBER',
        'settings.company.profile.attributes.vatGroupMember.options.NOT_MEMBER',
      ]);
      // The three non-exempt regimes are a choice the company must make; nothing is derived for it.
      expect(info?.companyProfileValues).toEqual({});
    });
  });

  it('refuses the simplified VAT regime for a French company, and stores nothing', async () => {
    await withCompany(async (companyId) => {
      const write = edit(companyId, { reportingProfile: { vatRegime: 'SIMPLIFIED' } });

      await expect(write).rejects.toBeInstanceOf(BadRequestException);
      await expect(write).rejects.toThrow(/reportingProfile.vatRegime must be one of/);
      const stored = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
      expect(stored.reportingProfile).toBeNull();
    });
  });

  it('derives the VAT regime from the VAT exemption switch, and refuses to let the company declare it', async () => {
    await withCompany(async (companyId) => {
      await edit(companyId, { exemptVat: true });

      expect((await service.getCompanyInfo(companyId))?.companyProfileValues).toEqual({
        vatRegime: 'FRANCHISE',
      });
      await expect(edit(companyId, { reportingProfile: { vatRegime: 'NORMAL' } })).rejects.toThrow(
        /reportingProfile.vatRegime follows from the company's own settings and cannot be declared/,
      );
      await expect(edit(companyId, { reportingProfile: { vatRegime: 'NORMAL' } })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  it('revalidates the stored profile when only the VAT exemption switch changes', async () => {
    await withCompany(async (companyId) => {
      await edit(companyId, { reportingProfile: { vatDebitsOption: 'EXERCISED' } });
      expect((await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).reportingProfile).toEqual(
        { vatDebitsOption: 'EXERCISED' },
      );

      const exempt = await edit(companyId, { exemptVat: true });
      expect(exempt.reportingProfile).toEqual({});
      expect((await service.getCompanyInfo(companyId))?.companyProfileValues).toEqual({
        vatRegime: 'FRANCHISE',
      });

      const normal = await edit(companyId, { exemptVat: false });
      expect(normal.reportingProfile).toEqual({});
      expect((await service.getCompanyInfo(companyId))?.companyProfileValues).toEqual({});
    });
  });

  it('a Portuguese company is asked nothing', async () => {
    await withCompany(async (companyId) => {
      await prisma.company.update({
        where: { id: companyId },
        data: { country: 'Portugal', countryCode: 'PT' },
      });

      expect((await service.getCompanyInfo(companyId))?.companyProfileAttributes).toEqual([]);
    });
  });

  it('a German company is asked its EC sales list period, and nothing else', async () => {
    await withCompany(async (companyId) => {
      await prisma.company.update({
        where: { id: companyId },
        data: { country: 'Germany', countryCode: 'DE' },
      });

      const attributes = (await service.getCompanyInfo(companyId))?.companyProfileAttributes ?? [];
      // `vatRegime` is never asked: it follows from the small-business exemption setting (section 19
      // UStG), which takes a small business out of the EC sales list.
      expect(attributes.map((attribute) => attribute.key)).toEqual(['ecSalesListPeriod', 'vatRegime']);
      const asked = attributes.filter((attribute) => attribute.derived === undefined);
      expect(asked.map((attribute) => attribute.key)).toEqual(['ecSalesListPeriod']);
      expect(asked[0].values.map((value) => value.value)).toEqual(['MONTHLY', 'QUARTERLY', 'ANNUAL']);
      expect(asked[0].askedWhen).toBeUndefined();
      expect(attributes[1].derived).toEqual({
        source: 'exemptVat',
        whenTrue: 'SMALL_BUSINESS',
        whenFalse: 'REGULAR',
      });
    });
  });

  it('stores a declared size category, and clears it with null', async () => {
    await withCompany(async (companyId) => {
      expect(
        (await edit(companyId, { reportingProfile: { sizeCategory: 'MICRO' } })).reportingProfile,
      ).toEqual({
        sizeCategory: 'MICRO',
      });
      expect((await edit(companyId, { reportingProfile: { sizeCategory: null } })).reportingProfile).toEqual(
        {},
      );
    });
  });

  it('leaves the stored profile alone when an edit does not mention it', async () => {
    await withCompany(async (companyId) => {
      await edit(companyId, { reportingProfile: { sizeCategory: 'SME' } });

      expect((await edit(companyId, { name: 'Renamed' })).reportingProfile).toEqual({ sizeCategory: 'SME' });
    });
  });

  it('pushes a changed profile to the declaration channel, never on an unrelated rename', async () => {
    const sync = syncDeclaredCompanyProfile as unknown as Mock;
    await withCompany(async (companyId) => {
      sync.mockClear();
      await edit(companyId, { name: 'Renamed' });
      expect(sync).not.toHaveBeenCalled();

      await edit(companyId, { reportingProfile: { sizeCategory: 'SME' } });
      expect(sync).toHaveBeenCalledWith(companyId);
    });
  });

  it('refuses a value the attribute does not list, and an attribute the country does not ask for (400)', async () => {
    await withCompany(async (companyId) => {
      await expect(edit(companyId, { reportingProfile: { sizeCategory: 'HUGE' } })).rejects.toThrow(
        /reportingProfile.sizeCategory must be one of LARGE, MID, SME, MICRO, not "HUGE"/,
      );
      await expect(edit(companyId, { reportingProfile: { headcount: '12' } })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect((await prisma.company.findUnique({ where: { id: companyId } }))?.reportingProfile).toBeNull();
    });
  });

  it('drops the values the new country does not ask for when the company moves country', async () => {
    await withCompany(async (companyId) => {
      await edit(companyId, { reportingProfile: { sizeCategory: 'SME' } });

      const moved = await edit(companyId, { country: 'Portugal', countryCode: 'PT' });

      expect(moved.reportingProfile).toEqual({});
    });
  });
});

/**
 * End-to-end proof that a new company's owner always gets a seat: `createCompany` reserves it through
 * `withSeatReservation`, against real Prisma and a real subscription row. Gated on the same billing flag
 * production reads, set and restored per test.
 */
describe('CompanyService#createCompany - issue #535: the owner always gets a seat', () => {
  let service: CompanyService;
  const ORIGINAL_BILLING_FLAG = process.env.WARNING__ENABLE_BILLING_FOR_USERS__WARNING;

  beforeAll(() => {
    service = new CompanyService(fakeWebhookDispatcher);
  });

  beforeEach(() => {
    process.env.WARNING__ENABLE_BILLING_FOR_USERS__WARNING = 'true';
  });

  afterEach(() => {
    if (ORIGINAL_BILLING_FLAG === undefined) {
      delete process.env.WARNING__ENABLE_BILLING_FOR_USERS__WARNING;
    } else {
      process.env.WARNING__ENABLE_BILLING_FOR_USERS__WARNING = ORIGINAL_BILLING_FLAG;
    }
  });

  it('seats the creating user at desk 1 on their own brand-new company, never in the waiting list', async () => {
    const owner = await prisma.user.create({
      data: {
        id: randomUUID(),
        firstname: 'Fresh',
        lastname: 'Owner',
        email: `company-service-spec-owner-${Date.now()}-${Math.random()}@example.com`,
      },
    });

    let companyId: string | undefined;
    try {
      const company = await service.createCompany(owner.id, {
        name: 'Issue 535 Fresh Co',
        country: 'France',
        countryCode: 'FR',
      } as never);
      companyId = company.id;

      const membership = await prisma.userCompany.findUnique({
        where: { userId_companyId: { userId: owner.id, companyId: company.id } },
      });
      expect(membership).not.toBeNull();
      expect(membership?.role).toBe('OWNER');
      expect(membership?.seatIndex).toBe(1);

      const subscription = await prisma.companySubscription.findUnique({ where: { companyId: company.id } });
      expect(subscription?.seats).toBe(1);

      const seatsView = await getSeatsView(company.id);
      expect(seatsView.waiting).toEqual([]);
      expect(seatsView.members).toHaveLength(1);
      expect(seatsView.members[0]).toMatchObject({ userId: owner.id, role: 'OWNER', seatIndex: 1 });
    } finally {
      if (companyId) await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined);
    }
  });
});

describe('CompanyService#createCompany - the document template of a new company', () => {
  it('starts a new company on the atelier template', async () => {
    const service = new CompanyService(fakeWebhookDispatcher);
    const owner = await prisma.user.create({
      data: {
        id: randomUUID(),
        firstname: 'Template',
        lastname: 'Owner',
        email: `company-service-spec-template-${Date.now()}-${Math.random()}@example.com`,
      },
    });
    let companyId: string | undefined;
    try {
      const company = await service.createCompany(owner.id, {
        name: 'Template Fresh Co',
        country: 'France',
        countryCode: 'FR',
      } as never);
      companyId = company.id;
      const stored = await prisma.company.findUnique({ where: { id: company.id } });
      expect(stored?.brandingTemplate).toBe('atelier');
    } finally {
      if (companyId) await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined);
    }
  });
});

describe('CompanyService - seller countries disabled on this instance', () => {
  const service = new CompanyService(fakeWebhookDispatcher);
  const original = process.env.DISABLED_SELLER_COUNTRIES;

  afterEach(() => {
    if (original === undefined) delete process.env.DISABLED_SELLER_COUNTRIES;
    else process.env.DISABLED_SELLER_COUNTRIES = original;
  });

  async function createOwner() {
    return prisma.user.create({
      data: {
        id: randomUUID(),
        firstname: 'Seller',
        lastname: 'Owner',
        email: `company-service-spec-seller-${Date.now()}-${Math.random()}@example.com`,
      },
    });
  }

  async function expectSellerCountryRefusal(promise: Promise<unknown>) {
    let thrown: unknown;
    try {
      await promise;
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as BadRequestException).getResponse()).toMatchObject({ code: 'SELLER_COUNTRY_DISABLED' });
  }

  it('creates a company in a country when the setting is unset', async () => {
    delete process.env.DISABLED_SELLER_COUNTRIES;
    const owner = await createOwner();
    let companyId: string | undefined;
    try {
      const company = await service.createCompany(owner.id, {
        name: 'Unset Setting Co',
        country: 'Portugal',
        countryCode: 'PT',
      } as never);
      companyId = company.id;
      expect(company.countryCode).toBe('PT');
    } finally {
      if (companyId) await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined);
    }
  });

  it('refuses to create a company in a listed country, before any row is written', async () => {
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';
    const owner = await createOwner();
    try {
      await expectSellerCountryRefusal(
        service.createCompany(owner.id, {
          name: 'Refused Co',
          country: 'Portugal',
          countryCode: 'PT',
        } as never),
      );
      expect(await prisma.userCompany.count({ where: { userId: owner.id } })).toBe(0);
    } finally {
      await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined);
    }
  });

  it('refuses it too when only the country name is given', async () => {
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';
    const owner = await createOwner();
    try {
      await expectSellerCountryRefusal(
        service.createCompany(owner.id, { name: 'Refused By Name Co', country: 'Portugal' } as never),
      );
    } finally {
      await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined);
    }
  });

  it('refuses moving an existing company to a listed country', async () => {
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';
    const company = await createTestCompany();
    try {
      await expectSellerCountryRefusal(
        service.editCompanyInfo(company.id, { country: 'Portugal', countryCode: 'PT' } as never),
      );
      const stored = await prisma.company.findUnique({ where: { id: company.id } });
      expect(stored?.countryCode).toBe('FR');
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });

  it('lets a company already established in a listed country keep editing its other settings', async () => {
    delete process.env.DISABLED_SELLER_COUNTRIES;
    const company = await prisma.company.create({
      data: {
        name: 'Already There Co',
        foundedAt: new Date('2020-01-01'),
        address: '1 Rua de Teste',
        postalCode: '1000-001',
        city: 'Lisboa',
        country: 'Portugal',
        countryCode: 'PT',
        phone: '+351210000000',
        email: `company-service-spec-pt-${Date.now()}-${Math.random()}@example.com`,
      },
    });
    process.env.DISABLED_SELLER_COUNTRIES = 'PT';
    try {
      const updated = await service.editCompanyInfo(company.id, { name: 'Renamed There Co' } as never);
      expect(updated.name).toBe('Renamed There Co');
    } finally {
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined);
    }
  });
});
