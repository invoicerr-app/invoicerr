import { PendingSignupRedisClient, createPendingSignupStore } from '@/lib/pending-signup-store';

/**
 * A fake honoring exactly `PendingSignupRedisClient` — no real Redis connection, but the same
 * shared-storage SEMANTICS a second process reading through a real client would see (a plain value
 * store keyed by string, `EX` recorded as an expiry the fake actually enforces): this is what proves
 * the store no longer depends on two requests sharing one process's memory, without needing a live
 * Redis for a unit spec (real cross-replica behavior is out of reach for a unit test either way; the
 * regression this file guards is "the store's own read/write/delete contract", not the network).
 */
function fakeRedisClient(now: () => number = () => Date.now()): PendingSignupRedisClient {
  const rows = new Map<string, { value: string; expiresAt: number }>();
  return {
    async set(key, value, _mode, ttlSeconds) {
      rows.set(key, { value, expiresAt: now() + ttlSeconds * 1000 });
      return 'OK';
    },
    async get(key) {
      const row = rows.get(key);
      if (!row) return null;
      if (row.expiresAt <= now()) {
        rows.delete(key);
        return null;
      }
      return row.value;
    },
    async del(key) {
      const existed = rows.has(key);
      rows.delete(key);
      return existed ? 1 : 0;
    },
  };
}

describe('createPendingSignupStore — deleted-user memberships', () => {
  const memberships = [{ companyId: 'company-1', role: 'OWNER' as const }];

  it('take* both returns AND clears the row in one call, so it cannot be read twice', async () => {
    const store = createPendingSignupStore(fakeRedisClient());
    await store.setPendingMembershipsForDeletedUser('user-1', memberships as never);
    expect(await store.takePendingMembershipsForDeletedUser('user-1')).toEqual(memberships);
    expect(await store.takePendingMembershipsForDeletedUser('user-1')).toEqual([]);
  });

  it('returns an empty array, never throws, when nothing was ever deposited for this user', async () => {
    const store = createPendingSignupStore(fakeRedisClient());
    expect(await store.takePendingMembershipsForDeletedUser('user-without-a-pending-row')).toEqual([]);
  });
});
