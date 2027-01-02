import { ShieldAlert, X } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { useSecurityAlert } from "@/hooks/queries"
import { useSessionUser } from "@/hooks/use-session-user"
import { cn } from "@/lib/utils"

const UPDATE_GUIDE_URL = "https://docs.invoicerr.app/docs/user-guide/security-updates"
const DISMISSED_KEY = "invoicerr.securityAlert.dismissed"

// Storage can be unavailable or hold anything: the banner then simply shows again.
function readDismissed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]")
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []
  } catch {
    return []
  }
}

function writeDismissed(ids: string[]) {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids))
  } catch {
    // Dismissed for this page view only.
  }
}

/**
 * Shown while the installed version is covered by a published security advisory, and only to whoever
 * manages the instance (the server decides, see `instance-owner.ts`). High and critical stay until the
 * instance is updated. Low and medium can be dismissed, and come back with an advisory not seen yet.
 */
export function SecurityBanner() {
  const { t } = useTranslation()
  const { user } = useSessionUser()
  const { data } = useSecurityAlert(user?.id)
  const [dismissed, setDismissed] = useState(readDismissed)
  const alert = data?.alert

  if (!alert) return null

  const dismissible = alert.severity === "low" || alert.severity === "medium"
  if (dismissible && alert.advisoryIds.every((id) => dismissed.includes(id))) return null

  const title = {
    critical: t("securityBanner.title.critical"),
    high: t("securityBanner.title.high"),
    medium: t("securityBanner.title.medium"),
    low: t("securityBanner.title.low"),
  }[alert.severity]

  const dismiss = () => {
    const ids = [...new Set([...dismissed, ...alert.advisoryIds])]
    writeDismissed(ids)
    setDismissed(ids)
    // The button leaves with the banner: keep keyboard users at the top of the page content.
    document.getElementById("main-content")?.focus()
  }

  return (
    // A named region rather than `role="alert"`: it is on every page, and must not interrupt a
    // screen reader on each load.
    <Alert
      role="region"
      aria-label={title}
      // Soft surfaces for both: readable body text and links, which the `destructive` variant's
      // 90% red on a card does not give.
      variant={dismissible ? "warning" : "default"}
      className={cn(
        "shrink-0 rounded-none border-x-0 border-t-0 md:px-6",
        dismissible ? "pe-14 md:pe-14" : "bg-destructive-soft text-destructive-soft-foreground",
      )}
      data-cy="security-banner"
      data-severity={alert.severity}
    >
      <ShieldAlert aria-hidden="true" />
      <AlertTitle className="line-clamp-none">{title}</AlertTitle>
      <AlertDescription className="text-current">
        <p>
          {alert.fixedVersion
            ? t("securityBanner.fix", { version: alert.fixedVersion })
            : t("securityBanner.noFix")}
        </p>
        <div className="flex flex-wrap gap-x-4">
          <a
            href={alert.advisoryUrl}
            target="_blank"
            rel="noreferrer"
            className="focus-ring inline-block rounded-sm py-1 underline underline-offset-4"
            data-cy="security-banner-advisory"
          >
            {t("securityBanner.advisory", { count: alert.advisoryIds.length })}
          </a>
          <a
            href={UPDATE_GUIDE_URL}
            target="_blank"
            rel="noreferrer"
            className="focus-ring inline-block rounded-sm py-1 underline underline-offset-4"
            data-cy="security-banner-update-guide"
          >
            {t("securityBanner.howToUpdate")}
          </a>
        </div>
      </AlertDescription>
      {dismissible && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute end-2 top-2 text-current hover:bg-current/10"
          onClick={dismiss}
          aria-label={t("securityBanner.dismiss")}
          data-cy="security-banner-dismiss"
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </Alert>
  )
}
