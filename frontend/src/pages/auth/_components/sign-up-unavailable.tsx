import { useTranslation } from "react-i18next"
import type { ReactNode } from "react"

import { AuthLink, AuthShell } from "@/pages/auth/_components/auth-shell"

/** The sign-up card of an instance where this page cannot create an account: no form, a way back. */
export function SignUpUnavailable({
  title,
  description,
  dataCy,
  children,
}: {
  title: string
  description: string
  dataCy: string
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <AuthShell
      title={title}
      description={description}
      footer={
        <AuthLink href="/auth/sign-in" dataCy="auth-signin-link">
          {t("auth.signup.oidcOnly.backToSignIn", "Back to sign in")}
        </AuthLink>
      }
      dataCy="auth-card"
    >
      <div data-cy={dataCy}>{children}</div>
    </AuthShell>
  )
}
