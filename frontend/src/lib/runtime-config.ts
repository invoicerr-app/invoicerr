/**
 * Configuration the browser reads at RUNTIME, from /config.json.
 *
 * `import.meta.env` is baked in at build time, and this project ships one image run against many
 * environments — so `entrypoint.sh` writes /config.json when the container starts and `main.tsx` loads
 * it into `window.__APP_CONFIG__` before rendering anything. This module is the single place that reads
 * it, replacing the copy of `getEnvVariable` that had been inlined separately into sign-in, sign-up and
 * `use-backend-health`.
 */

type RuntimeConfigWindow = Window & { __APP_CONFIG__?: Record<string, string | undefined> }

/** Fetches /config.json into `window.__APP_CONFIG__`; called once by `main.tsx` before the first render.
 *  Never throws: a missing or unreadable file leaves an empty config, so every read falls back to
 *  `import.meta.env`. */
export async function loadRuntimeConfig(): Promise<void> {
  try {
    const res = await fetch("/config.json", { cache: "no-store" })
    if (res.ok) {
      ;(window as RuntimeConfigWindow).__APP_CONFIG__ = await res.json()
      return
    }
  } catch (e) {
    // ignore, fallback to empty config
  }
  ;(window as RuntimeConfigWindow).__APP_CONFIG__ = {}
}

/** Runtime value first, build-time `import.meta.env` second (which is what `npm run dev` relies on). */
export function getEnvVariable(key: string): string | undefined {
  const runtime = (window as RuntimeConfigWindow).__APP_CONFIG__
  return runtime?.[key] || (import.meta.env as unknown as Record<string, string | undefined>)[key]
}

/** The backend origin for the few raw `fetch` calls made before a session exists (sign-in's SSO lookup,
 *  the health ping), read at runtime; "" means same origin. Not `use-fetch.ts#apiUrl`, which reads the
 *  build-time value on purpose. */
export function runtimeBackendUrl(): string {
  return getEnvVariable("VITE_BACKEND_URL") || ""
}

/**
 * The instance-wide OIDC provider id, or undefined when this instance registered none.
 *
 * `entrypoint.sh` publishes this ONLY when the backend actually registered the environment provider
 * (i.e. when OIDC_CLIENT_ID is set), and publishes the same sanitised id the backend registered — see
 * `backend/src/lib/sso-policy.ts#resolveEnvOidcProvider`. So "is there a button" and "what does the
 * button ask for" are one fact here rather than two that can disagree: showing a button for an
 * unregistered provider used to produce PROVIDER_NOT_FOUND, and asking for a different id than the one
 * registered used to produce a callback that matched nothing.
 */
export function envOidcProviderId(): string | undefined {
  const value = getEnvVariable("VITE_OIDC_PROVIDER_ID")
  return value && value.trim().length > 0 ? value : undefined
}

/**
 * Whether this instance accepts ONLY single sign-on.
 *
 * Mirrors `backend/src/lib/sso-policy.ts#isOidcOnly` exactly — "1"/"true", case-insensitive,
 * surrounding whitespace tolerated. The backend is what actually refuses email/password (and refuses
 * `set-password`); this only decides whether to render forms that would fail. Hiding a form is a
 * convenience, never the control.
 */
export function isOidcOnly(): boolean {
  return envFlag("VITE_OIDC_ONLY")
}

/**
 * Whether this instance should show the beta banner on its auth screens.
 *
 * Mirrors `ENABLE_BETA_BANNER` (see entrypoint.sh's own header for the raw env var -> config.json
 * mapping) with the same tolerant parsing every other instance-level switch here uses — "1"/"true",
 * case-insensitive, whitespace trimmed. Off by default: a deployment that never sets the variable
 * renders nothing new, exactly as before this flag existed. Unlike `isOidcOnly` above, nothing on
 * the backend enforces this — it only ever adds text to a page, so there is no server-side rule for
 * this function to mirror; see `components/beta-banner.tsx` for what it turns on.
 */
export function isBetaBannerEnabled(): boolean {
  return envFlag("VITE_ENABLE_BETA_BANNER")
}

/** An instance-level on/off switch: "1" or "true", case-insensitive, surrounding whitespace tolerated.
 *  The browser twin of `backend/src/utils/read-bool-env.ts#isEnvFlagOn`. */
function envFlag(key: string): boolean {
  const raw = (getEnvVariable(key) ?? "").trim().toLowerCase()
  return raw === "1" || raw === "true"
}
