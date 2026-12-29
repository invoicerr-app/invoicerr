import { hashInvitationCode } from './invitation-code';
import { carryInvitationThroughOAuth, signupInvitationCodeHash } from './signup-invitation';

const noOAuthState = async () => null;

describe('signupInvitationCodeHash', () => {
  it('reads the code posted with the sign-up request', async () => {
    const context = { path: '/sign-up/email', body: { invitationCode: 'CODE123' } };
    expect(await signupInvitationCodeHash(context, noOAuthState)).toBe(hashInvitationCode('CODE123'));
  });

  it.each([undefined, '', ['CODE123'], 42])('ignores a posted code of %j', async (invitationCode) => {
    const context = { path: '/sign-up/email', body: { invitationCode } };
    expect(await signupInvitationCodeHash(context, noOAuthState)).toBeUndefined();
  });

  it('reads the digest the server put in the OAuth state', async () => {
    const state = async () => ({ serverContext: { invitationCodeHash: 'digest' } });
    expect(await signupInvitationCodeHash({ path: '/callback/:id' }, state)).toBe('digest');
  });

  it('reads the digest from `serverContext` only', async () => {
    const state = async () => ({ invitationCodeHash: 'digest' });
    expect(await signupInvitationCodeHash({ path: '/callback/:id' }, state)).toBeUndefined();
  });

  it('has no invitation outside a request', async () => {
    expect(await signupInvitationCodeHash(null, noOAuthState)).toBeUndefined();
  });
});

describe('carryInvitationThroughOAuth', () => {
  it('stores the digest, never the code', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    await carryInvitationThroughOAuth({ path: '/sign-in/social', body: { invitationCode: 'CODE123' } }, add);
    expect(add).toHaveBeenCalledWith({ invitationCodeHash: hashInvitationCode('CODE123') });
  });

  it('does nothing without a code or on another route', async () => {
    const add = vi.fn();
    await carryInvitationThroughOAuth({ path: '/sign-in/social', body: {} }, add);
    await carryInvitationThroughOAuth({ path: '/sign-in/email', body: { invitationCode: 'CODE123' } }, add);
    expect(add).not.toHaveBeenCalled();
  });
});
