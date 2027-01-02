import type React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export interface FormPageDialogFooterProps {
  /** "page" keeps the bar pinned to the bottom of the viewport while scrolling. */
  presentation: "dialog" | "page"
  /** Quieter actions shown at the start of the footer. */
  footerStart?: React.ReactNode
  /** A running figure at the start of the footer on a phone, where the preview is out of sight. */
  footerSummary?: React.ReactNode
  submitting: boolean
  submitLabel: string
  submitDisabled: boolean
  submitTooltip?: string
  submitDataCy?: string
  cancelDataCy?: string
  onCancel: () => void
  onSubmit: () => void
}

/**
 * The action bar of a `FormPageDialog`. From `sm` up it is one row: the quieter actions, then the
 * summary where there is one, then the primary action. On a phone a summary and the primary action
 * share the bottom row, and the quieter actions (with the reasons an action is refused) sit on a
 * full-width row just above them instead of being hidden. Cancel gives way to the summary there;
 * the dialog's close control remains.
 */
export function FormPageDialogFooter({
  presentation,
  footerStart,
  footerSummary,
  submitting,
  submitLabel,
  submitDisabled,
  submitTooltip,
  submitDataCy,
  cancelDataCy,
  onCancel,
  onSubmit,
}: Readonly<FormPageDialogFooterProps>) {
  const { t } = useTranslation()
  // Only a phone with a summary switches to a grid: two columns, with the quieter actions ordered
  // first and spanning both so they get their own row above the summary and the primary action.
  // `empty:hidden` keeps an empty quieter-actions slot out of the grid, where it would leave a
  // phantom first row and its gap. Without a summary the footer is the plain single flex row.
  const stackedOnPhone = Boolean(footerSummary)
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-t bg-card px-4 py-3 sm:px-8",
        presentation === "page" &&
          "sticky bottom-0 z-20 bg-card/95 backdrop-blur-sm max-sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))]",
        stackedOnPhone && "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto]",
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-2 empty:hidden",
          stackedOnPhone && "max-sm:order-first max-sm:col-span-2",
        )}
      >
        {footerStart}
      </div>
      {footerSummary && (
        <div className={cn("min-w-0 me-auto lg:hidden", stackedOnPhone && "max-sm:col-start-1")}>
          {footerSummary}
        </div>
      )}
      <div
        className={cn("ms-auto flex items-center gap-2", stackedOnPhone && "max-sm:col-start-2 max-sm:ms-0")}
      >
        <Button
          type="button"
          variant="outline"
          disabled={submitting}
          onClick={onCancel}
          dataCy={cancelDataCy}
          className={cn(footerSummary && "max-sm:hidden")}
        >
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          loading={submitting}
          disabled={submitDisabled}
          tooltip={submitDisabled ? submitTooltip : undefined}
          onClick={onSubmit}
          dataCy={submitDataCy}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  )
}
