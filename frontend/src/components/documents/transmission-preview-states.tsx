import { Loader2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

interface UnverifiedProps {
  actionLabel: string
  onRetry?: () => void
}

/** Without `onRetry`, an invisible copy that only takes up the alert's room. */
export function TransmissionUnverified({ actionLabel, onRetry }: Readonly<UnverifiedProps>) {
  const { t } = useTranslation()
  return (
    <Alert
      variant="warning"
      className={onRetry ? undefined : "invisible"}
      aria-hidden={onRetry ? undefined : true}
      data-cy={onRetry ? "document-action-transmission-unverified" : undefined}
    >
      <AlertDescription className="gap-2">
        {t("documents.form.lockConfirmation.transmissionUnverified", { label: actionLabel })}
        <Button
          variant="outline"
          size="sm"
          onClick={onRetry}
          dataCy={onRetry ? "document-action-transmission-retry" : undefined}
        >
          {t("common.emptyState.retry")}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** As tall as the tallest answer, so a late alert never pushes the buttons down. */
export function TransmissionChecking({ actionLabel }: Readonly<{ actionLabel: string }>) {
  const { t } = useTranslation()
  return (
    <div className="grid *:[grid-area:1/1]">
      <TransmissionUnverified actionLabel={actionLabel} />
      <p
        role="status"
        className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
        data-cy="document-action-transmission-checking"
      >
        <Loader2Icon aria-hidden className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
        {t("documents.form.lockConfirmation.checkingTransmission", { label: actionLabel })}
      </p>
    </div>
  )
}
