import { useApiMutation, useApiQuery } from "@/hooks/use-api-query"
import { queryKeys } from "@/lib/query-keys"

import type { CreatedPortalAccess, PortalAccessSummary } from "@/types"

/**
 * The STAFF-facing half of the client portal — invite a client, list/revoke their access. Ordinary
 * session-authenticated calls (`useApiQuery`/`useApiMutation`, the SAME cookie every other screen in
 * the app already uses), the exact "invite CRUD" shape `use-share-links.ts` already holds for a
 * document link. Every mutation below invalidates that client's invite list through the function
 * form of `invalidateKeys`, since the key is only known from the mutation's own `clientId`.
 */
const invalidatePortalAccess = (vars: { clientId: string }) => [queryKeys.clients.portalAccess(vars.clientId)]

export function usePortalAccess(clientId: string, enabled: boolean) {
  return useApiQuery<PortalAccessSummary[]>(
    queryKeys.clients.portalAccess(clientId),
    `/api/clients/${clientId}/portal-access`,
    { enabled },
  )
}

/** Mints a fresh invite — the response's `token`/`path` are the ONLY time this API ever hands them
 *  back (same "shown once" contract `useCreateShareLink` already documents). */
export function useCreatePortalAccess() {
  return useApiMutation<{ clientId: string }, CreatedPortalAccess>(
    "POST",
    (vars) => `/api/clients/${vars.clientId}/portal-access`,
    { invalidateKeys: invalidatePortalAccess },
  )
}

export function useRevokePortalAccess() {
  return useApiMutation<{ clientId: string; tokenId: string }, { revoked: true }>(
    "DELETE",
    (vars) => `/api/clients/${vars.clientId}/portal-access/${vars.tokenId}`,
    { invalidateKeys: invalidatePortalAccess },
  )
}

/** "Cut off portal access entirely" — revokes every active invite for the client in one call, e.g.
 *  after a leaked link, rather than revoking each row one by one. */
export function useRevokeAllPortalAccess() {
  return useApiMutation<{ clientId: string }, { revoked: true }>(
    "DELETE",
    (vars) => `/api/clients/${vars.clientId}/portal-access`,
    { invalidateKeys: invalidatePortalAccess },
  )
}
