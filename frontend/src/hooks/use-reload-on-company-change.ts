import { useEffect, useRef } from "react"

import { useCompanies } from "@/hooks/queries"
import { authenticatedFetch } from "@/hooks/use-fetch"

/** Reloads a page Back restored from the back/forward cache when another company is active by now. */
export function useReloadOnCompanyChange(): void {
  const { activeCompanyId } = useCompanies()
  // The first company this document showed: the session refreshes itself on restore, the screen does not.
  const shownRef = useRef<string | null>(null)
  shownRef.current ??= activeCompanyId

  useEffect(() => {
    async function check(event: PageTransitionEvent) {
      const shown = shownRef.current
      if (!event.persisted || !shown) return
      try {
        const response = await authenticatedFetch("/api/auth/get-session")
        if (!response.ok) return
        const session = await response.json()
        if (session?.activeCompanyId !== shown) window.location.reload()
      } catch {
        // Offline: the restored page stays.
      }
    }
    window.addEventListener("pageshow", check)
    return () => window.removeEventListener("pageshow", check)
  }, [])
}
