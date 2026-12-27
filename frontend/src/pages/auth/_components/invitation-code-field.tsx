import { TicketIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { FieldLabel, fieldHelpId } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"

/**
 * A code only ever serves to join an existing company (backend/src/lib/registration-policy.ts), so it
 * sits behind a toggle until `shown`. It is `required` when this instance closed open sign-up.
 */
export function InvitationCodeField({
  shown,
  required,
  disabled,
  defaultValue,
  error,
  onReveal,
}: {
  shown: boolean
  required: boolean
  disabled: boolean
  defaultValue?: string
  error?: string
  onReveal: () => void
}) {
  const { t } = useTranslation()

  if (!shown) {
    return (
      <div>
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-sm text-muted-foreground"
          onClick={onReveal}
          aria-expanded={false}
          data-cy="auth-invitation-toggle"
        >
          {t("auth.signup.form.invitationCode.toggle")}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <FieldLabel
        htmlFor="invitationCode"
        required={required}
        description={
          required
            ? t("auth.signup.form.invitationCode.requiredHint")
            : t("auth.signup.form.invitationCode.hint")
        }
        helpDataCy={required ? "auth-invitation-required-hint" : undefined}
      >
        {required
          ? t("auth.signup.form.invitationCode.label")
          : t("auth.signup.form.invitationCode.labelOptional")}
      </FieldLabel>
      <div className="relative">
        <TicketIcon className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="invitationCode"
          name="invitationCode"
          placeholder={t("auth.signup.form.invitationCode.placeholder")}
          disabled={disabled}
          required={required}
          aria-describedby={fieldHelpId("invitationCode")}
          defaultValue={defaultValue}
          className="ps-9 font-mono uppercase placeholder:font-sans placeholder:normal-case"
          data-cy="auth-invitation-code-input"
        />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
