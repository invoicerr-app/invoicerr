import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ConfirmationDialog } from "@/components/confirmation-dialog"
import {
  DECLARATION_MARKED_DONE_CODE,
  DECLARATION_NOT_REQUIRED_CODE,
  DECLARATION_RETRIED_CODE,
  declarationReason,
} from "@/components/documents/conformity-verdict"
import { Button } from "@/components/ui/button"
import { isCompanyAdmin, useCompanies } from "@/hooks/queries/use-companies"
import {
  type DeclarationEntry,
  useMarkDeclarationDone,
  useRetryDeclaration,
} from "@/hooks/queries/use-declarations"
import { DeclarationCancelledError } from "@/lib/declaration-question"
import { cn } from "@/lib/utils"

const NEUTRAL_CODES = new Set<string>([
  DECLARATION_NOT_REQUIRED_CODE,
  DECLARATION_RETRIED_CODE,
  DECLARATION_MARKED_DONE_CODE,
])

/** The whole reason, and what can still be done about it. */
export default function DeclarationDetails({ declaration }: Readonly<{ declaration: DeclarationEntry }>) {
  const { t } = useTranslation()
  const { activeRole } = useCompanies()
  const retry = useRetryDeclaration()
  const markDone = useMarkDeclarationDone()
  const [confirming, setConfirming] = useState(false)

  const { statusCode, actorName } = declaration
  const document = declaration.displayNumber ?? declaration.documentId
  const busy = retry.isPending || markDone.isPending

  let reason = declaration.reason ? declarationReason(t, declaration.reason) : "-"
  if (actorName && statusCode === DECLARATION_RETRIED_CODE) {
    reason = t("declarations.reason.retried", { name: actorName })
  }
  if (actorName && statusCode === DECLARATION_MARKED_DONE_CODE) {
    reason = t("declarations.reason.markedDone", { name: actorName })
  }

  return (
    <div className="space-y-2">
      <p
        className={cn(NEUTRAL_CODES.has(statusCode) ? "text-muted-foreground" : "text-destructive")}
        data-cy="declaration-error"
      >
        {reason}
      </p>
      {declaration.resolvable && isCompanyAdmin(activeRole) && (
        <div className="flex flex-wrap gap-2">
          {!declaration.payment?.cancelled && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              loading={retry.isPending}
              aria-label={t("declarations.actions.retryLabel", { document })}
              dataCy="declaration-retry"
              onClick={() =>
                retry.mutate(declaration.id, {
                  onSuccess: () => toast.success(t("declarations.messages.retried")),
                  onError: (error: Error) => {
                    if (!(error instanceof DeclarationCancelledError)) toast.error(error.message)
                  },
                })
              }
            >
              {t("declarations.actions.retry")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            aria-label={t("declarations.actions.markDoneLabel", { document })}
            dataCy="declaration-mark-done"
            onClick={() => setConfirming(true)}
          >
            {t("declarations.actions.markDone")}
          </Button>
        </div>
      )}
      <ConfirmationDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("declarations.actions.confirmTitle")}
        description={
          declaration.payment?.cancelled
            ? t("declarations.actions.confirmCancelledDescription")
            : t("declarations.actions.confirmDescription")
        }
        detailLabel={t("declarations.table.document")}
        detailValue={document}
        confirmLabel={t("declarations.actions.markDone")}
        cancelLabel={t("declarations.actions.cancel")}
        loading={markDone.isPending}
        dataCy="declaration-mark-done-dialog"
        onConfirm={() =>
          markDone.mutate(declaration.id, {
            onSuccess: () => {
              setConfirming(false)
              toast.success(t("declarations.messages.markedDone"))
            },
            onError: (error: Error) => {
              setConfirming(false)
              toast.error(error.message)
            },
          })
        }
      />
    </div>
  )
}
