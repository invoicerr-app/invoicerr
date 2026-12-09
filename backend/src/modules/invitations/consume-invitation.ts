import type { CompanyRole, Prisma } from '../../../prisma/generated/prisma/client';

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
 * Returns `false` when the code was already consumed; each caller turns that into its own error.
 */
export async function consumeInvitationInTx(
  tx: Prisma.TransactionClient,
  invitation: { id: string; companyId: string; role: CompanyRole },
  userId: string,
): Promise<boolean> {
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
