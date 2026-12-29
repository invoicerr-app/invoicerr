import { TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"

/**
 * Rendered in place of the whole app shell when the no-free-seat gate's own query (`useSeats` in
 * `(app)/_layout.tsx`) settles into a genuine error (a transient 500, a network drop) rather than the
 * 404 that means "no billing here at all". Blocking on `null` forever with nothing on screen left a
 * member with no way to tell "still loading" from "broken", and no recourse short of a manual page
 * reload: this gives them the same "what happened, try again" shape every other failed fetch in the
 * app already gets.
 */
export const SeatCheckErrorScreen = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation()

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6">
      <EmptyState
        icon={TriangleAlert}
        tone="destructive"
        title={t("seatGate.errorTitle")}
        description={t("seatGate.errorDescription")}
        action={
          <Button type="button" variant="outline" onClick={onRetry} data-cy="seat-check-error-retry">
            {t("common.emptyState.retry")}
          </Button>
        }
        data-cy="seat-check-error-screen"
      />
    </div>
  )
}
