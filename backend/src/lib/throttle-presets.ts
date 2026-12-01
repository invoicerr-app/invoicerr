/**
 * The strict rate limit, 10 calls per minute, of the routes that take a guessable input or trigger an
 * outbound lookup: SSO lookup and domain verification, invitation check, public document and signature
 * links. Most are anonymous, hence the name. Shared so the six routes cannot drift apart; the looser and
 * stricter presets elsewhere stay local on purpose.
 */
export const STRICT_ANON_THROTTLE = { limit: 10, ttl: 60_000 } as const;
