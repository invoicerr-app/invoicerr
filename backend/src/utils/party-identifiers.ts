import prisma from '@/prisma/prisma.service';

/**
 * Deletes the `PartyIdentifier` rows whose scheme is no longer submitted. Shared by the client and
 * company `upsertPartyIdentifiers`, which call it after every entry has been validated and before
 * upserting the submitted ones.
 */
export async function deleteDroppedIdentifierSchemes(
  existing: ReadonlyArray<{ id: string; scheme: string }>,
  identifiers: ReadonlyArray<{ scheme: string }>,
): Promise<void> {
  const incomingSchemes = new Set(identifiers.map((i) => i.scheme));

  for (const row of existing) {
    if (!incomingSchemes.has(row.scheme)) {
      await prisma.partyIdentifier.delete({ where: { id: row.id } });
    }
  }
}
