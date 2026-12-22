import { describe, expect, it, vi } from 'vitest';

import { DEMO_RESTRICTED_KEY } from '@/decorators/demo-restricted.decorator';

import { InvitationsController } from './invitations.controller';

vi.mock('@/lib/pending-signup-store', () => ({
  createPendingSignupStore: vi.fn(),
  createRedisClientForPendingSignups: vi.fn(),
}));
vi.mock('./invitations.service', () => ({ InvitationsService: class {} }));

describe('invitations on a demo instance (#1281)', () => {
  it('refuses to create a code nobody could ever sign up with', () => {
    expect(Reflect.getMetadata(DEMO_RESTRICTED_KEY, InvitationsController.prototype.createInvitation)).toBe(
      true,
    );
  });
});
