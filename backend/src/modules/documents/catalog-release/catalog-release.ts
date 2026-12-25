import { Logger } from '@nestjs/common';

import type { Prisma } from '../../../../prisma/generated/prisma/client';
import type { PrismaCatalogReleaseClient } from '../../../prisma/release-catalogs';
import { CATALOG_REVISION } from './catalog-revision';

const logger = new Logger('CatalogRelease');

// Seeding every country is a few thousand sequential upserts, and concurrent boots queue on the row.
const TRANSACTION_OPTIONS = { maxWait: 60_000, timeout: 120_000 };

export interface TransactionalClient {
  $transaction: <T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ) => Promise<T>;
}

export type CatalogReleaseResult<T> =
  | { applied: true; result: T }
  | { applied: false; databaseRevision: number };

/**
 * Runs `apply` only if this process's catalog is not older than the one already written to the
 * database. The revision claim and every row `apply` writes share one transaction: the claimed row
 * stays locked until commit, so two boots never interleave.
 */
export async function withCatalogRelease<T>(
  prisma: TransactionalClient,
  apply: (tx: PrismaCatalogReleaseClient) => Promise<T>,
  { revision = CATALOG_REVISION, force = false }: { revision?: number; force?: boolean } = {},
): Promise<CatalogReleaseResult<T>> {
  return prisma.$transaction<CatalogReleaseResult<T>>(async (tx) => {
    const claimed = await tx.$executeRaw`
      INSERT INTO "CatalogRelease" ("id", "revision") VALUES (1, ${revision}::int)
      ON CONFLICT ("id") DO UPDATE SET "revision" = EXCLUDED."revision"
      WHERE ${force}::boolean OR "CatalogRelease"."revision" <= EXCLUDED."revision"`;

    if (claimed === 0) {
      const { revision: databaseRevision } = await tx.catalogRelease.findUniqueOrThrow({ where: { id: 1 } });
      logger.warn(
        `The database holds catalog revision ${databaseRevision}, newer than revision ${revision} of ` +
          'this process: country catalogs left untouched.',
      );
      return { applied: false, databaseRevision };
    }

    const scoped: PrismaCatalogReleaseClient = {
      documentCountryActionRule: tx.documentCountryActionRule,
      countryIdentifierRequirement: tx.countryIdentifierRequirement,
      b2gRoutingRule: tx.b2gRoutingRule,
      // The seeds open their own transactions: they join this one instead.
      $transaction: (fn) => fn(scoped),
    };
    return { applied: true, result: await apply(scoped) };
  }, TRANSACTION_OPTIONS);
}
