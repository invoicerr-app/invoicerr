import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { format } from "date-fns"

import { DatePicker } from "@/components/date-picker"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { downloadBlob, fetchBlob } from "@/lib/download"

import { SettingsFormFooter, SettingsPage, SettingsSection } from "@/components/settings-section"

/**
 * The GENERIC accounting CSV export's own download UI (the CSV slice only;
 * a per-country ledger FORMAT is a future extension, see the backend's own
 * accounting-export.service.ts header). `GET /api/accounting-export?from=...&to=...` is hit directly
 * through `authenticatedFetch`, never a plain `<a href>`: the endpoint needs the session cookie, which
 * a bare anchor navigation to a DIFFERENT origin (`VITE_BACKEND_URL`) would not carry — the same
 * cross-port/cookie reasoning `received-invoice-download-button.tsx`'s own header already gives for
 * its PDF download. Unlike that button, this triggers an actual named "Save As" (a blob object URL fed
 * to a synthetic `<a download>`, then revoked) rather than `window.open`: a CSV has no useful "view
 * inline", so the server builds the CSV and this only delivers it.
 */
export default function AccountingExportSettings() {
  const { t } = useTranslation()
  const [from, setFrom] = useState<Date | null>(null)
  const [to, setTo] = useState<Date | null>(null)
  const [includeImported, setIncludeImported] = useState(false)
  const [downloading, setDownloading] = useState(false)

  const handleDownload = async () => {
    if (!from || !to) {
      toast.error(t("settings.accountingExport.messages.rangeRequired"))
      return
    }
    if (from > to) {
      toast.error(t("settings.accountingExport.messages.invalidRange"))
      return
    }

    // YYYY-MM-DD — exactly what the backend's own `from`/`to` query params expect (see
    // accounting-export.controller.ts): a calendar day, never an instant.
    const fromParam = format(from, "yyyy-MM-dd")
    const toParam = format(to, "yyyy-MM-dd")

    setDownloading(true)
    try {
      const imported = includeImported ? "&includeImported=true" : ""
      const blob = await fetchBlob(`/api/accounting-export?from=${fromParam}&to=${toParam}${imported}`)
      downloadBlob(blob, `accounting-export-${fromParam}_${toParam}.csv`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("settings.accountingExport.messages.error"))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <SettingsPage
      title={t("settings.accountingExport.title")}
      description={t("settings.accountingExport.description")}
      dataCy="accounting-export-section"
    >
      <SettingsSection
        dataCy="accounting-export-card"
        footer={
          <SettingsFormFooter>
            <Button
              type="button"
              onClick={() => void handleDownload()}
              loading={downloading}
              data-cy="accounting-export-download"
            >
              {t("settings.accountingExport.form.download")}
            </Button>
          </SettingsFormFooter>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>{t("settings.accountingExport.form.from")}</Label>
            <DatePicker value={from} onChange={setFrom} data-cy="accounting-export-from" />
          </div>
          <div className="space-y-1.5">
            <Label>{t("settings.accountingExport.form.to")}</Label>
            <DatePicker value={to} onChange={setTo} data-cy="accounting-export-to" />
          </div>
        </div>
        <div className="mt-4 flex items-center gap-2" data-cy="accounting-export-include-imported-field">
          <Checkbox
            id="accounting-export-include-imported"
            checked={includeImported}
            onCheckedChange={(checked) => setIncludeImported(checked === true)}
            data-cy="accounting-export-include-imported"
          />
          <Label htmlFor="accounting-export-include-imported">
            {t("settings.accountingExport.form.includeImported")}
          </Label>
        </div>
      </SettingsSection>
    </SettingsPage>
  )
}
