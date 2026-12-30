import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { genericOAuth } from 'better-auth/plugins';

import {
  companyForOAuthSignup,
  companyProviderId,
  providerIdFromEndpointContext,
  signupMayAssertVerifiedEmail,
} from '@/lib/sso-policy';

/**
 * Drives a real better-auth instance, so the context shape the create hooks receive is the library's
 * own and not a hand-written one.
 */
const ORIGIN = 'http://localhost:3000';
const COMPANY_ID = 'clx3k2j1p0000qwer1234asdf';
const COMPANY_PROVIDER = companyProviderId(COMPANY_ID);
const PASSWORD = 'correct-horse-battery-staple';

interface Seen {
  providerId: string | null;
  companyId: string | null;
  mayAssertVerifiedEmail: boolean;
}

function setup() {
  const before: Seen[] = [];
  const after: Seen[] = [];
  const read = (context: unknown): Seen => ({
    providerId: providerIdFromEndpointContext(context),
    companyId: companyForOAuthSignup(context),
    mayAssertVerifiedEmail: signupMayAssertVerifiedEmail(context),
  });

  const oidc = (providerId: string) => ({
    providerId,
    clientId: 'client',
    clientSecret: 'secret',
    authorizationUrl: 'https://idp.example.test/authorize',
    getToken: async () => ({ accessToken: 'access' }),
    getUserInfo: async () => ({
      id: `sub-${providerId}`,
      email: `${providerId.toLowerCase()}@acme.test`,
      name: 'Ada Lovelace',
      emailVerified: true,
    }),
  });

  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'a-test-secret-that-is-long-enough-for-better-auth-0123456789',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    socialProviders: {
      google: {
        clientId: 'client',
        clientSecret: 'secret',
        verifyIdToken: async () => true,
        getUserInfo: async () => ({
          user: { id: 'sub-google', email: 'idtoken@acme.test', name: 'Ada', emailVerified: true },
          data: { sub: 'sub-google' },
        }),
      },
    },
    plugins: [genericOAuth({ config: [oidc(COMPANY_PROVIDER), oidc('pocketid')] })],
    databaseHooks: {
      user: {
        create: {
          before: async (_user, context) => {
            before.push(read(context));
          },
          after: async (_user, context) => {
            after.push(read(context));
          },
        },
      },
    },
    logger: { disabled: true },
  });

  /** The browser redirect flow: start the sign-in, then come back on the callback with its state. */
  async function signInThroughRedirect(provider: string) {
    const { headers, response } = await auth.api.signInSocial({
      body: { provider, callbackURL: '/dashboard' },
      returnHeaders: true,
    });
    const state = new URL(response.url as string).searchParams.get('state') as string;
    const cookie = headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');

    await auth.handler(
      new Request(`${ORIGIN}/api/auth/callback/${provider}?code=abc&state=${encodeURIComponent(state)}`, {
        headers: { cookie },
      }),
    );
  }

  return { auth, before, after, signInThroughRedirect };
}

const NOT_SSO: Seen = { providerId: null, companyId: null, mayAssertVerifiedEmail: true };

describe('which provider a brand-new user arrived through, on a real better-auth instance', () => {
  it('reads no provider on /sign-up/email', async () => {
    const { auth, before, after } = setup();
    const body = { email: 'grace@acme.test', password: PASSWORD, name: 'Grace', provider: COMPANY_PROVIDER };

    await auth.api.signUpEmail({ body });

    expect(before).toEqual([NOT_SSO]);
    expect(after).toEqual([NOT_SSO]);
  });

  it('reads no provider on /sign-up/email over HTTP', async () => {
    const { auth, before } = setup();
    const body = { email: 'grace@acme.test', password: PASSWORD, name: 'Grace', provider: COMPANY_PROVIDER };

    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify(body),
      }),
    );

    expect(response.status).toBe(200);
    expect(before).toEqual([NOT_SSO]);
  });

  it("reads a company's own SSO off /callback/:id", async () => {
    const { before, after, signInThroughRedirect } = setup();
    const seen = { providerId: COMPANY_PROVIDER, companyId: COMPANY_ID, mayAssertVerifiedEmail: false };

    await signInThroughRedirect(COMPANY_PROVIDER);

    expect(before).toEqual([seen]);
    expect(after).toEqual([seen]);
  });

  it('reads the instance-wide provider off /callback/:id, with no company', async () => {
    const { before, signInThroughRedirect } = setup();

    await signInThroughRedirect('pocketid');

    expect(before).toEqual([{ providerId: 'pocketid', companyId: null, mayAssertVerifiedEmail: true }]);
  });

  it('reads the provider off /sign-in/social with an id token', async () => {
    const { auth, before, after } = setup();
    const seen = { providerId: 'google', companyId: null, mayAssertVerifiedEmail: true };

    await auth.api.signInSocial({ body: { provider: 'google', idToken: { token: 'id-token' } } });

    expect(before).toEqual([seen]);
    expect(after).toEqual([seen]);
  });
});
