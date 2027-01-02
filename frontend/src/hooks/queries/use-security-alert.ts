import { useApiQuery } from "@/hooks/use-api-query"
import { queryKeys } from "@/lib/query-keys"

export interface SecurityAlert {
  severity: "low" | "medium" | "high" | "critical"
  advisoryIds: string[]
  advisoryUrl: string
  fixedVersion: string | null
}

/**
 * `GET /api/instance/security-alert`. The server decides who gets an answer: everyone but whoever
 * manages the instance receives `{ alert: null }`. Keyed by user, so one account's answer is never
 * shown to the next one signing in on the same tab.
 */
export function useSecurityAlert(userId: string | undefined) {
  return useApiQuery<{ alert: SecurityAlert | null }>(
    queryKeys.instance.securityAlert(userId),
    "/api/instance/security-alert",
    { staleTime: 60 * 60_000, enabled: !!userId },
  )
}
