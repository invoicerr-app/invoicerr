import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { AuthShell } from "@/pages/auth/_components/auth-shell"

/** The sign-up page of an instance closed to everyone, invitation codes included. */
export function SignUpClosed() {
  const { t } = useTranslation()
  return (
    <AuthShell
      title={t("auth.signup.closed.title", "Sign-ups are closed")}
      description={t(
        "auth.signup.closed.description",
        "This is a public demo, so no new account can be created. Sign in with the demo account.",
      )}
      dataCy="auth-card"
    >
      <div data-cy="auth-signup-closed">
        <Button asChild className="w-full">
          <a href="/auth/sign-in" data-cy="auth-signin-link">
            {t("auth.signup.signInLink")}
          </a>
        </Button>
      </div>
    </AuthShell>
  )
}
