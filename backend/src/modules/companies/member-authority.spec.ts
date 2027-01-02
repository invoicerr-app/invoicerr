/** Real Prisma against `DATABASE_URL`, like `companies.service.spec.ts`. */
import { vi } from 'vitest';

import { randomUUID } from 'node:crypto';

vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

import { ExecutionContext } from '@nestjs/common';

import { cleanupAfterUserDelete } from '@/modules/auth-extended/account-lifecycle';
import { PortalAuthGuard } from '@/modules/client-portal/portal-auth.guard';
import { generatePortalToken } from '@/modules/client-portal/portal-token';
import { createPortalToken } from '@/modules/client-portal/portal-token.persistence';
import { TransferService } from '@/modules/company/transfer/transfer.service';
import { consumeInvitationInTx, isInvitationHonoured } from '@/modules/invitations/consume-invitation';
import prisma from '@/prisma/prisma.service';

import type { CompanyRole } from '../../../prisma/generated/prisma/client';
import { CompaniesService } from './companies.service';

const mail = { sendForCompany: vi.fn().mockResolvedValue({ message: 'sent' }) };
const companies = new CompaniesService({} as never, mail as never);
const transfers = new TransferService(mail as never);

const companyIds: string[] = [];
const userIds: string[] = [];

async function createUser() {
  const id = randomUUID();
  userIds.push(id);
  return prisma.user.create({
    data: { id, firstname: 'Test', lastname: 'User', email: `${id}@example.com` },
  });
}

async function createCompany() {
  const company = await prisma.company.create({
    data: {
      name: `Member Test Co ${randomUUID()}`,
      foundedAt: new Date('2020-01-01'),
      address: '1 Test Street',
      postalCode: '75000',
      city: 'Paris',
      country: 'France',
      countryCode: 'FR',
      phone: '+33100000000',
      email: `${randomUUID()}@example.com`,
    },
  });
  companyIds.push(company.id);
  return company;
}

async function addMember(companyId: string, role: CompanyRole) {
  const user = await createUser();
  await prisma.userCompany.create({ data: { userId: user.id, companyId, role } });
  return user;
}

/** A company that keeps an owner whatever happens to `author`. */
async function setup(authorRole: CompanyRole) {
  const company = await createCompany();
  await addMember(company.id, 'OWNER');
  const author = await addMember(company.id, authorRole);
  return { companyId: company.id, author };
}

function invite(companyId: string, createdById: string, role: CompanyRole) {
  return prisma.invitationCode.create({
    data: { codeHash: randomUUID(), codePrefix: 'TESTCODE', companyId, createdById, role },
  });
}

async function portalLink(companyId: string, createdByUserId: string) {
  const client = await prisma.client.create({
    data: { companyId, name: 'Test client', country: 'France', isActive: true },
  });
  const { token, tokenHash } = generatePortalToken();
  const record = await createPortalToken({
    companyId,
    clientId: client.id,
    createdByUserId,
    tokenHash,
    expiresAt: new Date(Date.now() + 60_000),
  });
  return { token, record };
}

function openPortal(token: string): Promise<boolean> {
  const request = { headers: { authorization: `Bearer ${token}` } };
  const context = { switchToHttp: () => ({ getRequest: () => request }) };
  return new PortalAuthGuard().canActivate(context as unknown as ExecutionContext);
}

async function pendingTransfer(companyId: string, fromUserId: string) {
  const recipient = await createUser();
  const transfer = await prisma.companyOwnershipTransfer.create({
    data: {
      companyId,
      fromUserId,
      toEmail: recipient.email,
      toUserId: recipient.id,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  return { recipient, transfer };
}

const roleOf = async (companyId: string, userId: string) =>
  (await prisma.userCompany.findUnique({ where: { userId_companyId: { userId, companyId } } }))?.role;

const statusOf = async (id: string) =>
  (await prisma.companyOwnershipTransfer.findUniqueOrThrow({ where: { id } })).status;

afterAll(async () => {
  await prisma.companyOwnershipTransfer.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.userCompany.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

describe('invitations follow their author current role', () => {
  it.each([
    ['no longer a member', 'ADMIN', null, 'MEMBER'],
    ['now a member', 'ADMIN', 'MEMBER', 'MEMBER'],
    ['now an admin, for an owner invitation', 'OWNER', 'ADMIN', 'OWNER'],
  ] as const)('refuses a code whose author is %s', async (_label, before, after, granted) => {
    const { companyId, author } = await setup(before);
    const invitation = await invite(companyId, author.id, granted);
    // Written straight to the table, so the invitation row survives.
    const where = { userId_companyId: { userId: author.id, companyId } };
    if (after) await prisma.userCompany.update({ where, data: { role: after } });
    else await prisma.userCompany.delete({ where });
    const joiner = await createUser();

    await expect(isInvitationHonoured(prisma, invitation)).resolves.toBe(false);
    await expect(
      prisma.$transaction((tx) => consumeInvitationInTx(tx, invitation, joiner.id)),
    ).rejects.toThrow('Invalid invitation code');
    await expect(roleOf(companyId, joiner.id)).resolves.toBeUndefined();
  });

  it('accepts a code whose author can still grant its role', async () => {
    const { companyId, author } = await setup('ADMIN');
    const invitation = await invite(companyId, author.id, 'MEMBER');
    const joiner = await createUser();

    await expect(prisma.$transaction((tx) => consumeInvitationInTx(tx, invitation, joiner.id))).resolves.toBe(
      true,
    );
    await expect(roleOf(companyId, joiner.id)).resolves.toBe('MEMBER');
  });
});

describe('a sign-up overlapping the author account deletion', () => {
  it('lets both finish', async () => {
    const { companyId, author } = await setup('ADMIN');
    const invitation = await invite(companyId, author.id, 'MEMBER');
    const joiner = await createUser();
    let deletion: Promise<unknown> | undefined;

    const signUp = prisma.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`;
      // Starts the deletion between the author check and the claim, and waits until it is blocked.
      const claim = async (args: Parameters<typeof tx.invitationCode.updateMany>[0]) => {
        deletion = prisma.user.delete({ where: { id: author.id } }).then(() => 'deleted');
        deletion.catch(() => undefined);
        await vi.waitFor(
          async () => {
            const [{ blocked }] = await prisma.$queryRaw<{ blocked: number }[]>`
              SELECT count(*)::int AS "blocked" FROM pg_stat_activity
              WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
            expect(blocked).toBeGreaterThan(0);
          },
          { timeout: 3_000, interval: 20 },
        );
        return tx.invitationCode.updateMany(args);
      };
      const paused = {
        $queryRaw: tx.$queryRaw.bind(tx),
        userCompany: tx.userCompany,
        invitationCode: { updateMany: claim },
      } as unknown as typeof tx;
      return consumeInvitationInTx(paused, invitation, joiner.id);
    });

    await expect(signUp).resolves.toBe(true);
    await expect(deletion).resolves.toBe('deleted');
    await expect(roleOf(companyId, joiner.id)).resolves.toBe('MEMBER');
  });
});

describe('portal links follow their author membership', () => {
  it('stops opening the portal once the author is not a member', async () => {
    const { companyId, author } = await setup('MEMBER');
    const { token } = await portalLink(companyId, author.id);
    await expect(openPortal(token)).resolves.toBe(true);

    await prisma.userCompany.delete({ where: { userId_companyId: { userId: author.id, companyId } } });

    await expect(openPortal(token)).rejects.toThrow('invalid, expired, or revoked');
  });

  it('marks the links of a deleted account as revoked', async () => {
    const { companyId, author } = await setup('MEMBER');
    const { record } = await portalLink(companyId, author.id);

    await cleanupAfterUserDelete(author.id, []);

    const after = await prisma.clientPortalToken.findUniqueOrThrow({ where: { id: record.id } });
    expect(after.revokedAt).not.toBeNull();
  });
});

describe('transfer requests follow their sender role', () => {
  it.each(['ADMIN', null] as const)('refuses to finalize when the sender is now %s', async (after) => {
    const { companyId, author } = await setup('OWNER');
    const { recipient, transfer } = await pendingTransfer(companyId, author.id);
    const where = { userId_companyId: { userId: author.id, companyId } };
    if (after) await prisma.userCompany.update({ where, data: { role: after } });
    else await prisma.userCompany.delete({ where });

    await expect(transfers.acceptTransfer(transfer.id, recipient.id)).rejects.toThrow('no longer an owner');
    await expect(roleOf(companyId, recipient.id)).resolves.toBeUndefined();
    await expect(statusOf(transfer.id)).resolves.toBe('PENDING');
  });
});

describe('pending items on a membership change', () => {
  async function pendingItems() {
    const { companyId, author } = await setup('OWNER');
    const owner = await invite(companyId, author.id, 'OWNER');
    const member = await invite(companyId, author.id, 'MEMBER');
    const { record } = await portalLink(companyId, author.id);
    const { transfer } = await pendingTransfer(companyId, author.id);
    const remaining = async () => ({
      invitations: (await prisma.invitationCode.findMany({ where: { createdById: author.id } }))
        .map((row) => row.id)
        .sort(),
      linkRevoked: !!(await prisma.clientPortalToken.findUniqueOrThrow({ where: { id: record.id } }))
        .revokedAt,
      transfer: await statusOf(transfer.id),
    });
    return { companyId, authorId: author.id, all: [owner.id, member.id].sort(), member, remaining };
  }

  it('keeps what an admin may still grant after a demotion', async () => {
    const { companyId, authorId, member, remaining } = await pendingItems();

    await companies.changeMemberRole(companyId, authorId, 'ADMIN');

    await expect(remaining()).resolves.toEqual({
      invitations: [member.id],
      linkRevoked: false,
      transfer: 'CANCELED',
    });
  });

  it.each(['removeMember', 'leaveCompany'] as const)('withdraws everything on %s', async (action) => {
    const { companyId, authorId, remaining } = await pendingItems();

    if (action === 'removeMember') await companies.removeMember(companyId, 'OWNER', authorId);
    else await companies.leaveCompany(companyId, authorId);

    await expect(remaining()).resolves.toEqual({
      invitations: [],
      linkRevoked: true,
      transfer: 'CANCELED',
    });
  });

  it('changes nothing on a promotion', async () => {
    const { companyId, authorId, all, remaining } = await pendingItems();

    await companies.changeMemberRole(companyId, authorId, 'OWNER');

    await expect(remaining()).resolves.toEqual({
      invitations: all,
      linkRevoked: false,
      transfer: 'PENDING',
    });
  });
});
