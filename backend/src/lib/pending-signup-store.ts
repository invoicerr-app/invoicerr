/**
 * Durable, cross-replica store for the short-lived state `deleteUser.beforeDelete` hands to
 * `deleteUser.afterDelete` (`lib/auth.ts`). A bare `Map` only works when both run on one process.
 *
 * Its client comes from `lib/redis-connection.ts`, the backend's single Redis client factory, rather
 * than from a different module's internal helper: `lib/` stays decoupled from `modules/documents/`.
 *
 * `createPendingSignupStore` takes the client as a parameter specifically so a spec can drive it
 * against a fake honoring the same minimal interface, without opening a real connection — the same
 * "pure function over injected facts" shape `lib/secret-guard.ts#assertSecretsConfiguredForBoot`
 * already uses `env` for.
 */
import type Redis from 'ioredis';

import { createLibRedisClient } from '@/lib/redis-connection';
import { AccountMembership } from '@/modules/auth-extended/account-lifecycle';

/** The exact subset of `ioredis`'s own API this module calls — never the whole client — so a test
 *  double never has to implement anything beyond it. */
export interface PendingSignupRedisClient {
  set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<unknown>;
}

// `beforeDelete` → `afterDelete` are two hooks of the SAME `deleteUser` request — this only needs to
// bridge that one request's own lifetime. Five minutes is slack for a slow request, never meant to
// survive past it.
const DELETED_USER_MEMBERSHIPS_TTL_SECONDS = 5 * 60;

const deletedUserMembershipsKey = (userId: string): string =>
  `pending-signup:deleted-user-memberships:${userId}`;

export interface PendingSignupStore {
  setPendingMembershipsForDeletedUser(userId: string, memberships: AccountMembership[]): Promise<void>;
  /** Reads AND deletes in one call — the two `Map` call sites in `lib/auth.ts` always did both
   *  together (`get` then `delete`), and a row that outlives its own read must not be replayable by a
   *  later, unrelated request for the same `userId` (a user id is only ever reused after full deletion,
   *  but there is no reason to rely on that instead of just not leaving the fact lying around). */
  takePendingMembershipsForDeletedUser(userId: string): Promise<AccountMembership[]>;
}

export function createPendingSignupStore(client: PendingSignupRedisClient): PendingSignupStore {
  return {
    async setPendingMembershipsForDeletedUser(userId, memberships) {
      await client.set(
        deletedUserMembershipsKey(userId),
        JSON.stringify(memberships),
        'EX',
        DELETED_USER_MEMBERSHIPS_TTL_SECONDS,
      );
    },
    async takePendingMembershipsForDeletedUser(userId) {
      const key = deletedUserMembershipsKey(userId);
      const raw = await client.get(key);
      await client.del(key);
      return raw ? (JSON.parse(raw) as AccountMembership[]) : [];
    },
  };
}

/** Built by `lib/redis-connection.ts#createLibRedisClient`, so it resolves the same Redis as every
 *  other client of this backend.
 *
 * `lazyConnect: true`: the socket is opened on the FIRST actual command, never at construction —
 * so merely importing a module that calls this never itself opens a connection. */
export function createRedisClientForPendingSignups(): Redis {
  return createLibRedisClient({ lazyConnect: true });
}
