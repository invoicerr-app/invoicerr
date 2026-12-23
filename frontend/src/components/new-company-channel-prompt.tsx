import { useEffect, useRef, useState } from "react"

import ChannelConnectPrompt from "@/components/channel-connect-prompt"
import { usePost } from "@/hooks/use-fetch"

/**
 * The channel nudge for a company that was just created. The channel routes answer for the session's
 * active company, so the new one is made active first; the prompt stays hidden if that is refused, rather
 * than describing the previous company. No reload here: the onboarding dialog reloads when it closes.
 */
export default function NewCompanyChannelPrompt({ companyId }: Readonly<{ companyId: string }>) {
  const { trigger } = usePost<{ success: boolean }>("/api/companies/switch")
  const [active, setActive] = useState(false)
  const requested = useRef(false)

  useEffect(() => {
    if (requested.current) return
    requested.current = true
    const activate = async () => {
      if (await trigger({ companyId })) setActive(true)
    }
    void activate()
  }, [companyId, trigger])

  return active ? <ChannelConnectPrompt /> : null
}
