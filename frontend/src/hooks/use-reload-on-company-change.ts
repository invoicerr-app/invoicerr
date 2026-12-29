import { useEffect, useRef } from "react"

import { useCompanies } from "@/hooks/queries"
import { authenticatedFetch } from "@/hooks/use-fetch"
import { useSessionUser } from "@/hooks/use-session-user"

/** Reloads a page Back restored from the back/forward cache when the user or company has changed. */
export function useReloadOnCompanyChange(): void {
  const { activeCompanyId } = useCompanies()
  const { user } = useSessionUser()
  // What this document first showed: the session refreshes itself on restore, the screen does not.
  const shownRef = useRef({ companyId: activeCompanyId, userId: user?.id })

  useEffect(() => {
    async function check(event: PageTransitionEvent) {
      if (!event.persisted) return
      const shown = shownRef.current
      try {
        const response = await authenticatedFetch("/api/auth/get-session")
        if (!response.ok) return
        const session = await response.json()
        const companyId = session?.activeCompanyId ?? null
        if (companyId !== shown.companyId || session?.user?.id !== shown.userId) window.location.reload()
      } catch {
        // Offline: the restored page stays.
      }
    }
    window.addEventListener("pageshow", check)
    return () => window.removeEventListener("pageshow", check)
  }, [])
}
