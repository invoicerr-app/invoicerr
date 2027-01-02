/**
 * Who gets told that this instance runs a vulnerable version: whoever manages it, and nobody else.
 * Not `CompanyRole.OWNER`, which every tenant of a shared instance holds.
 *
 *  - Hosted billing (SaaS) or demo mode: nobody.
 *  - API keys: never.
 *  - `INSTANCE_OPERATOR_EMAILS` set: those addresses, verified, exactly as `InstanceOperatorGuard`.
 *  - Not set: the account that created the instance, while it is still `OWNER` of a company. Its id is
 *    stored once (`InstanceOwner`), so deleting it leaves nobody rather than promoting the next one.
 */
import { instanceOperatorEmails, isInstanceOperator } from '@/lib/instance-operators';
import { isBillingEnabled } from '@/modules/billing/billing-flag';
import { isDemoModeEnabled } from '@/modules/demo/demo-flag';
import prisma from '@/prisma/prisma.service';
import type { RequestWithUser } from '@/types/request';

import { CompanyRole } from '../../../prisma/generated/prisma/client';

async function instanceOwnerUserId(): Promise<string | null> {
  const recorded = await prisma.instanceOwner.findUnique({ where: { id: 'instance' } });
  if (recorded) return recorded.userId;

  const first = await prisma.user.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!first) return null;
  // `skipDuplicates`: two first requests racing record the same account, neither fails.
  await prisma.instanceOwner.createMany({ data: [{ userId: first.id }], skipDuplicates: true });
  return first.id;
}

export async function managesInstance(request: Pick<RequestWithUser, 'user' | 'scopes'>): Promise<boolean> {
  if (isBillingEnabled() || isDemoModeEnabled()) return false;
  const { user, scopes } = request;
  if (scopes !== null || !user) return false;

  // Recorded even when operators are configured: removing the variable later must not hand the role
  // to whichever account is oldest by then.
  const ownerId = await instanceOwnerUserId();

  if (instanceOperatorEmails().length > 0) {
    return isInstanceOperator(user.email) && user.emailVerified === true;
  }

  if (ownerId !== user.id) return false;
  const owned = await prisma.userCompany.count({ where: { userId: user.id, role: CompanyRole.OWNER } });
  return owned > 0;
}
