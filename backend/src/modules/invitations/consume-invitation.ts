import { BadRequestException } from '@nestjs/common';

import { registrationDenialMessage } from '@/lib/registration-policy';
import {
  canGrantByInvitation,
  currentMemberRole,
  lockMemberRole,
} from '@/modules/companies/member-authority';

import type { CompanyRole, Prisma } from '../../../prisma/generated/prisma/client';

/** Pre-flight twin of the check below, so sign-up is refused before an account exists. A used code
 *  is left to its own "already used" answer. */
export async function isInvitationHonoured(
  client: Prisma.TransactionClient,
  invitation: { companyId: string; role: CompanyRole; createdById: string; usedAt: Date | null },
): Promise<boolean> {
  if (invitation.usedAt) return true;
  const authorRole = await currentMemberRole(client, invitation.companyId, invitation.createdById);
  return canGrantByInvitation(authorRole, invitation.role);
}

/**
 * Marks an invitation code used and attaches `userId` to the company and role it was issued for, inside
 * the caller's `withSeatReservation` transaction. Both the sign-up path (`lib/auth.ts`) and the
 * accept-a-link path (`InvitationsService.useInvitation`) consume codes through here.
 *
 * Running in the SAME transaction as the seat reservation means a `NoFreeSeatError` (thrown before
 * either write runs, see `withSeatReservation`'s own header) rolls `usedAt` back too, so a refused code
 * stays valid to retry once a seat frees up rather than being burned for nothing.
 *
 * `updateMany` guarded on `usedAt: null`, never a plain `update`: each caller's own `usedAt` check runs
 * OUTSIDE this transaction, so two concurrent consumers of the same still-unused code (two sign-ups,
 * two tabs opening one link, or one of each) would otherwise both pass it and both write, minting two
 * `UserCompany` rows for one nominative invitation. `withSeatReservation`'s own row lock only
 * serializes reservations for the SAME company when billing is enabled; self-hosted mode (the default)
 * runs with no lock at all, so this guarded `WHERE usedAt IS NULL` is what makes consumption atomic in
 * every mode.
 *
 * Upsert, not a plain create: re-using an invitation for a user who already belongs to the company is a
 * no-op, never a unique-constraint failure.
 *
 * The author's role is re-read and locked here: a code is only honoured while its author may still
 * grant the role it carries.
 *
 * Returns `false` when the code was already consumed; each caller turns that into its own error.
 */
export async function consumeInvitationInTx(
  tx: Prisma.TransactionClient,
  invitation: { id: string; companyId: string; role: CompanyRole; createdById: string },
  userId: string,
): Promise<boolean> {
  const authorRole = await lockMemberRole(tx, invitation.companyId, invitation.createdById);
  if (!canGrantByInvitation(authorRole, invitation.role)) {
    throw new BadRequestException(registrationDenialMessage('invalid_code'));
  }

  const { count } = await tx.invitationCode.updateMany({
    where: { id: invitation.id, usedAt: null },
    data: { usedAt: new Date(), usedById: userId },
  });
  if (count === 0) return false;
  await tx.userCompany.upsert({
    where: { userId_companyId: { userId, companyId: invitation.companyId } },
    create: { userId, companyId: invitation.companyId, role: invitation.role },
    update: {},
  });
  return true;
}
