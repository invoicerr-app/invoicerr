import { BillingBanner } from "@/components/billing-banner"
import { DemoBanner } from "@/components/demo-banner"
import { OfflineBanner } from "@/components/offline-banner"
import { SecurityBanner } from "@/components/security-banner"

/** The strips above the page header of the signed-in app. Each decides for itself whether to show. */
export function ShellBanners() {
  return (
    <>
      <OfflineBanner />
      <SecurityBanner />
      <DemoBanner />
      <BillingBanner />
    </>
  )
}
