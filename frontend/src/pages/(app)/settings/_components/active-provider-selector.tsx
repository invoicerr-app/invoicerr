import { TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { usePost } from "@/hooks/use-fetch"
import { useMutationWithToast } from "@/hooks/use-mutation-with-toast"
import type { Company } from "@/types"
import type { ChannelsResponse } from "@/types/channels"

import { SettingsSection } from "@/components/settings-section"

/** What `GET /api/payments/active-provider` returns. */
export interface ActiveProviderResponse {
  providerId: string | null
}

/**
 * Which CONNECTED provider's Pay link a client actually sees (`Company.paymentProviderId`): a
 * DIFFERENT question from "is provider X connected" (each `PaymentProviderCard` above, independently):
 * bring-your-own-account lets a company hold credentials for more than one provider at once (e.g.
 * testing Mollie alongside an already-live Stripe), so which one is ACTIVE for the portal's Pay link
 * must be its own explicit choice, see `Company.paymentProviderId`'s own schema.prisma comment,
 * which already promised "its own small selector on the Payments settings screen" that this component
 * is. It shows the provider the server says is in use, and asks for a choice when there is none.
 * Hidden until at least one provider is connected: there is nothing to choose between before then.
 */
export function ActiveProviderSelector({
  providers,
  channels,
  inUse,
  onChanged,
}: {
  providers: readonly { id: string; title: string }[]
  channels: ChannelsResponse | null | undefined
  inUse: ActiveProviderResponse | null
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const { trigger: save } = useMutationWithToast(
    usePost<Company>("/api/company/info"),
    t("settings.payments.messages.activeProviderError", "Failed to update the active payment provider"),
  )

  const connectedIds = new Set(
    (channels?.configured ?? []).filter((c) => c.isActive).map((c) => c.providerId),
  )
  if (connectedIds.size === 0 || !inUse) return null
  const options = providers.filter((provider) => connectedIds.has(provider.id))

  const handleChange = async (value: string) => {
    const result = await save({ paymentProviderId: value })
    if (!result) return // error already toasted by the wrapper
    toast.success(t("settings.payments.messages.activeProviderSuccess", "Active payment provider updated"))
    onChanged()
  }

  return (
    <SettingsSection
      title={t("settings.payments.activeProvider.title", "Active provider")}
      description={t(
        "settings.payments.activeProvider.description",
        "The provider behind the Pay button in the client portal.",
      )}
      dataCy="payment-active-provider-card"
    >
      {!inUse.providerId && (
        <Alert variant="warning" className="mb-3" data-cy="payment-active-provider-missing">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription className="text-warning-foreground">
            {t(
              "settings.payments.activeProvider.missing",
              "Choose a provider. Until you do, your clients can't pay online.",
            )}
          </AlertDescription>
        </Alert>
      )}
      <Select value={inUse.providerId ?? ""} onValueChange={handleChange}>
        <SelectTrigger
          className="w-full sm:w-64"
          aria-label={t("settings.payments.activeProvider.title", "Active provider")}
          data-cy="payment-active-provider-select"
        >
          <SelectValue placeholder={t("settings.payments.activeProvider.placeholder", "Select a provider")} />
        </SelectTrigger>
        <SelectContent>
          {options.map((provider) => (
            <SelectItem
              key={provider.id}
              value={provider.id}
              data-cy={`payment-active-provider-option-${provider.id}`}
            >
              {provider.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsSection>
  )
}
