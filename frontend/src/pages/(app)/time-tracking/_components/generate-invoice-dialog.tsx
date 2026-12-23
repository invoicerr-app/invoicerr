import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ApiError } from "@/hooks/use-api-query"
import { useCompanyCurrency, useGenerateInvoiceFromTimeEntries } from "@/hooks/queries"
import { formatMajor } from "@/lib/money"
import type { GenerateInvoiceFromTimeEntriesResult, TimeEntry } from "@/types"

import { entryAmount, entryHours } from "./entry-amount"
import { interfaceLocale } from "@/lib/interface-locale"

const HOURS = { minimumFractionDigits: 2, maximumFractionDigits: 2 }

interface GenerateInvoiceDialogProps {
  clientId: string
  entries: TimeEntry[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onGenerated: (result: GenerateInvoiceFromTimeEntriesResult) => void
}

export function GenerateInvoiceDialog({
  clientId,
  entries,
  open,
  onOpenChange,
  onGenerated,
}: GenerateInvoiceDialogProps) {
  const { t } = useTranslation()
  const currency = useCompanyCurrency()
  const { mutateAsync: generateInvoice, isPending } = useGenerateInvoiceFromTimeEntries()

  const total = entries.reduce((sum, entry) => sum + entryAmount(entry, currency ?? ""), 0)

  const handleConfirm = async () => {
    try {
      const result = await generateInvoice({ clientId, entryIds: entries.map((entry) => entry.id) })
      toast.success(t("timeTracking.generateInvoice.messages.success"))
      onOpenChange(false)
      onGenerated(result)
    } catch (err) {
      console.error(err)
      // A 409 here means someone else billed one of these entries in the meantime (the double-billing
      // guard — see the backend's TimeEntriesService.billToInvoice) — a DIFFERENT, more specific
      // message than a plain failure, so the user understands to just reload the list rather than retry
      // the exact same click.
      toast.error(
        err instanceof ApiError && err.status === 409
          ? t("timeTracking.generateInvoice.messages.conflict")
          : t("timeTracking.generateInvoice.messages.error"),
      )
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-full max-w-[calc(100%-2rem)] sm:max-w-xl" dataCy="generate-invoice-dialog">
        <DialogHeader>
          <DialogTitle>{t("timeTracking.generateInvoice.title")}</DialogTitle>
        </DialogHeader>

        <div className="max-h-80 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("timeTracking.generateInvoice.columns.description")}</TableHead>
                <TableHead className="text-right">
                  {t("timeTracking.generateInvoice.columns.hours")}
                </TableHead>
                <TableHead className="text-right">
                  {t("timeTracking.generateInvoice.columns.total")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id} data-cy={`generate-invoice-row-${entry.id}`}>
                  <TableCell>{entry.description || entry.project.name}</TableCell>
                  <TableCell dir="ltr" className="text-right tabular-nums">
                    {entryHours(entry).toLocaleString(interfaceLocale(), HOURS)}
                  </TableCell>
                  <TableCell dir="ltr" className="amount text-right">
                    {formatMajor(entryAmount(entry, currency ?? ""), currency ?? "")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="amount flex justify-end gap-1 text-base" data-cy="generate-invoice-total">
          {t("timeTracking.generateInvoice.total")}: {formatMajor(total, currency ?? "")}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
            {t("timeTracking.actions.cancel")}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={isPending || entries.length === 0}
            dataCy="generate-invoice-confirm"
          >
            {t("timeTracking.generateInvoice.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
