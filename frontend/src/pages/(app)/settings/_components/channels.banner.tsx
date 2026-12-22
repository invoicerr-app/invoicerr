import { AlertTriangle, Info } from "lucide-react"
import type { TFunction } from "i18next"

import { ChannelBannerSource, formatMandateDate, legalChannelLabel } from "@/components/channel-banner"
import { countryName } from "@/lib/display-names"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import type { ChannelPolicyBanner } from "@/types/channels"

export function ChannelBanner({
  banner,
  t,
  language,
}: Readonly<{
  banner?: ChannelPolicyBanner
  t: TFunction
  language: string
}>) {
  if (!banner) return null
  const country = countryName(language, banner.countryCode)
  const channel = legalChannelLabel(t, banner.legalChannelId ?? "")
  const date = formatMandateDate(language, banner.mandatedFrom)

  // Owner review of #527: ONE plain sentence in the reader's own language, normal warning weight
  // (never `variant="destructive"` - this is not an error the user caused) - the full statute quote
  // moves behind `ChannelBannerSource`'s `?`.
  if (banner.tone === "mandated") {
    return (
      <Alert variant="warning" data-cy="channels-banner">
        <AlertTriangle aria-hidden="true" />
        <AlertTitle>
          {t("settings.channels.banner.mandatedTitle", "Mandatory transmission channel")}
        </AlertTitle>
        <AlertDescription>
          <p>
            {banner.effectiveNow === false
              ? t(
                  "settings.channels.banner.mandatedFutureBody",
                  "From {{date}}, your invoices from {{country}} must go through {{channel}}.",
                  { date, country, channel },
                )
              : t(
                  "settings.channels.banner.mandatedBody",
                  "Since {{date}}, your invoices from {{country}} must go through {{channel}}.",
                  { date, country, channel },
                )}
          </p>
          <ChannelBannerSource provenance={banner.provenance} t={t} />
        </AlertDescription>
      </Alert>
    )
  }

  if (banner.tone === "suggested") {
    return (
      <Alert data-cy="channels-banner">
        <Info aria-hidden="true" />
        <AlertTitle>
          {t("settings.channels.banner.suggestedTitle", "Recommended transmission channel")}
        </AlertTitle>
        <AlertDescription>
          <p>
            {t(
              "settings.channels.banner.suggestedBody",
              "{{country}} recommends {{channel}} for your invoices. Not yet a legal obligation - connecting it is optional.",
              { country, channel },
            )}
          </p>
          <ChannelBannerSource provenance={banner.provenance} t={t} />
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <Alert data-cy="channels-banner">
      <Info aria-hidden="true" />
      <AlertTitle>
        {t("settings.channels.banner.noneTitle", "No transmission channel is imposed on {{country}}", {
          country,
        })}
      </AlertTitle>
      <AlertDescription>
        {t(
          "settings.channels.banner.noneBody",
          "Any lawful transport, including email, may be used to send your invoices.",
        )}
      </AlertDescription>
    </Alert>
  )
}
