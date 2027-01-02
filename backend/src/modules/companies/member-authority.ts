import { CompanyRole, type Prisma } from '../../../prisma/generated/prisma/client';

type Client = Prisma.TransactionClient;

/** Whether a member holding `role` (none: not a member) may hand out `granted` by invitation. */
export function canGrantByInvitation(role: CompanyRole | null | undefined, granted: CompanyRole): boolean {
  if (role === CompanyRole.OWNER) return true;
  return role === CompanyRole.ADMIN && granted !== CompanyRole.OWNER;
}

/** The author's CURRENT role, without a lock: for checks made before a transaction. */
export async function currentMemberRole(
  client: Client,
  companyId: string,
  userId: string,
): Promise<CompanyRole | null> {
  const membership = await client.userCompany.findUnique({
    where: { userId_companyId: { userId, companyId } },
    select: { role: true },
  });
  return membership?.role ?? null;
}

/**
 * Same read, holding the membership row until the transaction ends, so a role change or removal cannot
 * slip between the check and the write that relies on it. Take this lock BEFORE writing any pending
 * item of that author: `withdrawPendingItems`' callers lock in the same order.
 */
export async function lockMemberRole(
  tx: Client,
  companyId: string,
  userId: string,
): Promise<CompanyRole | null> {
  // User row first: deleting an account locks it before the rows that cascade from it.
  await tx.$queryRaw`SELECT 1 FROM "user" WHERE "id" = ${userId} FOR KEY SHARE`;
  const rows = await tx.$queryRaw<{ role: CompanyRole }[]>`
    SELECT "role" FROM "user_company" WHERE "userId" = ${userId} AND "companyId" = ${companyId} FOR UPDATE`;
  return rows[0]?.role ?? null;
}

/** Withdraws what `userId` left pending that their new `role` (null: left) no longer covers. */
export async function withdrawPendingItems(
  tx: Client,
  companyId: string,
  userId: string,
  role: CompanyRole | null,
): Promise<void> {
  const roles = Object.values(CompanyRole).filter((granted) => !canGrantByInvitation(role, granted));
  if (roles.length > 0) {
    await tx.invitationCode.deleteMany({
      where: { companyId, createdById: userId, usedAt: null, role: { in: roles } },
    });
  }
  if (role !== CompanyRole.OWNER) {
    await tx.companyOwnershipTransfer.updateMany({
      where: { companyId, fromUserId: userId, status: 'PENDING' },
      data: { status: 'CANCELED', canceledAt: new Date() },
    });
  }
  if (role === null) {
    await tx.clientPortalToken.updateMany({
      where: { companyId, createdByUserId: userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
