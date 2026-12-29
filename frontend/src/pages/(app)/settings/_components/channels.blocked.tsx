import { AlertTriangle } from "lucide-react"
import { useTranslation } from "react-i18next"

import { legalChannelLabel } from "@/components/channel-banner"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

export interface BlockedChannel {
  providerId: string
  legalChannelId?: string
  operatorName?: string
}

export function BlockedChannels({
  blocked,
  mandatedChannelId,
  onDisconnect,
}: Readonly<{
  blocked: BlockedChannel[]
  mandatedChannelId?: string
  onDisconnect: (providerId: string) => void
}>) {
  const { t } = useTranslation()
  const channel = legalChannelLabel(t, mandatedChannelId ?? "")

  return blocked.map(({ providerId, legalChannelId, operatorName }) => {
    const operator = operatorName ?? providerId
    return (
      <Alert key={providerId} variant="destructive" data-cy={`channel-detail-${legalChannelId}-blocked`}>
        <AlertTriangle aria-hidden="true" />
        <AlertTitle>
          {t("settings.channels.blocked.refusedTitle", "{{operator}} cannot send your mandated invoices", {
            operator,
          })}
        </AlertTitle>
        <AlertDescription className="gap-2">
          <p>
            {t(
              "settings.channels.blocked.refusedBody",
              "Invoices covered by your country's mandate must go through {{channel}}. {{operator}} does not qualify, so sending them is refused. Connect an operator listed under {{channel}} and choose it as your invoice transport. Disconnecting {{operator}} also stops any declaration it files for you.",
              { channel, operator },
            )}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onDisconnect(providerId)}
            data-cy={`channel-detail-${legalChannelId}-blocked-disconnect`}
          >
            {t("settings.channels.blocked.disconnect", "Disconnect {{operator}}", { operator })}
          </Button>
        </AlertDescription>
      </Alert>
    )
  })
}
