/**
 * Who gets the security alert, against a real Postgres: only the instance operators, or else the
 * account that created the instance.
 */
import { type Mock, vi } from 'vitest';

import prisma from '@/prisma/prisma.service';
import type { RequestWithUser } from '@/types/request';

import { CompanyRole } from '../../../prisma/generated/prisma/client';
import { SecurityAlertController } from './security-alert.controller';
import type { SecurityAlertService } from './security-alert.service';

const ALERT = {
  severity: 'high' as const,
  advisoryIds: ['GHSA-h'],
  advisoryUrl: 'https://example.test/GHSA-h',
  fixedVersion: '26.12.0-beta.6',
};

const NOBODY_FLAGS = ['WARNING__ENABLE_BILLING_FOR_USERS__WARNING', 'DEMO_MODE'];

describe('SecurityAlertController', () => {
  const suffix = `security-alert-${Date.now()}`;
  const ids = {
    first: `${suffix}-first`,
    otherOwner: `${suffix}-other-owner`,
    admin: `${suffix}-admin`,
    member: `${suffix}-member`,
  };
  const companyIds: string[] = [];
  const getAlert: Mock = vi.fn().mockResolvedValue(ALERT);
  const controller = new SecurityAlertController({ getAlert } as unknown as SecurityAlertService);
  let previousRow: { userId: string } | null = null;

  const ask = (userId: string | null, extra: Partial<{ scopes: string[]; verified: boolean }> = {}) =>
    controller.get({
      user: userId
        ? { id: userId, email: `${userId}@example.com`, emailVerified: extra.verified ?? true }
        : undefined,
      scopes: extra.scopes ?? null,
    } as unknown as RequestWithUser);

  async function company(memberships: [string, CompanyRole][]) {
    const created = await prisma.company.create({
      data: {
        name: `${suffix}-${companyIds.length}`,
        currency: 'EUR',
        address: '1 rue Test',
        postalCode: '75001',
        city: 'Paris',
        country: 'France',
        phone: '+33100000000',
        email: `${suffix}@example.com`,
        foundedAt: new Date('2020-01-01'),
      },
    });
    companyIds.push(created.id);
    for (const [userId, role] of memberships) {
      await prisma.userCompany.create({ data: { userId, companyId: created.id, role } });
    }
  }

  beforeAll(async () => {
    for (const id of Object.values(ids)) {
      await prisma.user.create({
        data: { id, firstname: 'Sam', lastname: 'Doe', email: `${id}@example.com` },
      });
    }
    await company([
      [ids.first, CompanyRole.OWNER],
      [ids.admin, CompanyRole.ADMIN],
      [ids.member, CompanyRole.MEMBER],
    ]);
    await company([[ids.otherOwner, CompanyRole.OWNER]]);
    // Other specs share this database, so the stored row is set here rather than derived from it.
    previousRow = await prisma.instanceOwner.findUnique({ where: { id: 'instance' } });
  });

  beforeEach(async () => {
    await prisma.instanceOwner.upsert({
      where: { id: 'instance' },
      create: { userId: ids.first },
      update: { userId: ids.first },
    });
    getAlert.mockClear();
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await prisma.instanceOwner.deleteMany({});
    if (previousRow) await prisma.instanceOwner.create({ data: { userId: previousRow.userId } });
    await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
  });

  it('answers the first account while it still owns a company', async () => {
    await expect(ask(ids.first)).resolves.toEqual({ alert: ALERT });
  });

  it.each(['otherOwner', 'admin', 'member'] as const)('tells %s nothing', async (who) => {
    await expect(ask(ids[who])).resolves.toEqual({ alert: null });
    expect(getAlert).not.toHaveBeenCalled();
  });

  it('tells an anonymous caller and an API key nothing', async () => {
    await expect(ask(null)).resolves.toEqual({ alert: null });
    await expect(ask(ids.first, { scopes: [] })).resolves.toEqual({ alert: null });
  });

  it('records the oldest account when nothing is stored yet', async () => {
    await prisma.instanceOwner.deleteMany({});
    const oldest = await prisma.user.findFirst({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    await ask(ids.member);
    const row = await prisma.instanceOwner.findUnique({ where: { id: 'instance' } });
    expect(row?.userId).toBe(oldest?.id);
  });

  it('records the first account even while operators are configured', async () => {
    await prisma.instanceOwner.deleteMany({});
    vi.stubEnv('INSTANCE_OPERATOR_EMAILS', 'someone-else@example.com');
    await ask(ids.member);
    await expect(prisma.instanceOwner.count()).resolves.toBe(1);
  });

  it('passes the role to nobody once the first account is deleted', async () => {
    await prisma.instanceOwner.update({ where: { id: 'instance' }, data: { userId: 'deleted-account' } });
    for (const id of Object.values(ids)) {
      await expect(ask(id)).resolves.toEqual({ alert: null });
    }
  });

  it('answers only verified operators once INSTANCE_OPERATOR_EMAILS is set', async () => {
    vi.stubEnv('INSTANCE_OPERATOR_EMAILS', `${ids.member}@example.com`);
    await expect(ask(ids.member)).resolves.toEqual({ alert: ALERT });
    await expect(ask(ids.member, { verified: false })).resolves.toEqual({ alert: null });
    await expect(ask(ids.first)).resolves.toEqual({ alert: null });
  });

  it.each(NOBODY_FLAGS)('tells nobody under %s', async (flag) => {
    vi.stubEnv(flag, 'true');
    vi.stubEnv('INSTANCE_OPERATOR_EMAILS', `${ids.first}@example.com`);
    await expect(ask(ids.first)).resolves.toEqual({ alert: null });
  });
});
