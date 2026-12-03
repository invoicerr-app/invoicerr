import { useState } from "react"
import type React from "react"
import type { FieldValues, UseFormReturn } from "react-hook-form"
import { useTranslation } from "react-i18next"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

export interface DiscardGuard {
  /** Pass to the dialog's own `onOpenChange` (and to any Cancel / Close button as `(false)`). */
  handleOpenChange: (next: boolean) => void
  /** The "Discard changes?" confirm, to render next to the dialog it guards. */
  confirmDialog: React.ReactNode
}

/**
 * Asks before closing a dirty form, shared by `FormPageDialog` and `SteppedDialog`.
 *
 * The X button, Escape and an outside click all funnel through Radix's own `onOpenChange`; routing
 * it through `handleOpenChange` keeps `open` under the CALLER's control (this never calls
 * `onOpenChange(false)` itself while the form is dirty), so Radix's attempt to close is a no-op
 * until the confirm resolves it one way or the other.
 */
export function useDiscardGuard<T extends FieldValues>(
  form: UseFormReturn<T>,
  onOpenChange: (open: boolean) => void,
  dataCy?: string,
): DiscardGuard {
  const { t } = useTranslation()
  const [confirmingClose, setConfirmingClose] = useState(false)

  // `form.formState` is itself a lazy Proxy: react-hook-form only starts COMPUTING `isDirty` (its own
  // internal `useForm` effect, gated behind `_proxyFormState.isDirty`) once something reads it during
  // a RENDER; reading it only later, inside an event handler, is too late for that first read.
  // Proven live (2026-09-16): typing into a single field then pressing Escape closed the dialog
  // immediately, no confirm, on the VERY FIRST close attempt of the dialog's life. Destructuring
  // here, every render, is what keeps it primed from the start; the value itself is also what
  // `handleOpenChange` reads.
  const { isDirty } = form.formState

  function handleOpenChange(next: boolean) {
    if (next || !isDirty) {
      onOpenChange(next)
      return
    }
    setConfirmingClose(true)
  }

  const confirmDialog = (
    <AlertDialog open={confirmingClose} onOpenChange={setConfirmingClose}>
      <AlertDialogContent data-cy={dataCy && `${dataCy}-discard-confirm`}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("documents.form.stepped.discardTitle", "Discard changes?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              "documents.form.stepped.discardDescription",
              "You have unsaved changes. Closing now will lose them.",
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-cy={dataCy && `${dataCy}-discard-cancel`}>
            {t("documents.form.stepped.keepEditing", "Keep editing")}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setConfirmingClose(false)
              onOpenChange(false)
            }}
            data-cy={dataCy && `${dataCy}-discard-confirm-btn`}
          >
            {t("documents.form.stepped.discardConfirm", "Discard")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { handleOpenChange, confirmDialog }
}
