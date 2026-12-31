/**
 * The invitation code of a sign-up, read from the request creating the account, or from the state of
 * the OAuth flow for a provider sign-up.
 */
import { hashInvitationCode } from './invitation-code';

const codeHashOf = (code: unknown): string | undefined =>
  typeof code === 'string' && code.length > 0 ? hashInvitationCode(code) : undefined;

/** Before `/sign-in/social`: keeps the code's digest in the server-only part of the OAuth state. */
export async function carryInvitationThroughOAuth(
  ctx: { path?: string; body?: unknown },
  addServerContext: (values: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  if (ctx.path !== '/sign-in/social') return;
  const { invitationCode } = (ctx.body ?? {}) as { invitationCode?: unknown };
  const invitationCodeHash = codeHashOf(invitationCode);
  if (invitationCodeHash) await addServerContext({ invitationCodeHash });
}

export async function signupInvitationCodeHash(
  context: unknown,
  readOAuthState: () => Promise<{ serverContext?: Record<string, unknown> } | null>,
): Promise<string | undefined> {
  const { path, body } = (context ?? {}) as { path?: string; body?: { invitationCode?: unknown } };
  if (path === '/sign-up/email') return codeHashOf(body?.invitationCode);
  if (!path?.startsWith('/callback/')) return undefined;
  // The before hook above puts the digest in `serverContext`.
  const hash = (await readOAuthState())?.serverContext?.invitationCodeHash;
  return typeof hash === 'string' ? hash : undefined;
}
