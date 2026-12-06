import { authClient } from "@/lib/auth"

interface SessionUser {
  id?: string
  firstname?: string
  lastname?: string
  email?: string
  /** The account's own language preference (`User.locale`). */
  locale?: string | null
  twoFactorEnabled?: boolean | null
}

/**
 * The signed-in user's profile fields (and the raw session, for callers gating on its presence).
 * additionalFields (firstname/lastname/locale) and the two-factor flag aren't reflected in the
 * client's session type - `use-companies.ts` widens the same way for the same reason.
 */
export function useSessionUser() {
  const { data: session, isPending, refetch } = authClient.useSession()
  const user = (session as unknown as { user?: SessionUser } | null)?.user
  return { session, user, isPending, refetch }
}
