import { Compass } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"

export default function NotFound() {
  const { t } = useTranslation()

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-5 bg-background p-6 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-sunken text-ink-2">
        <Compass className="size-6" aria-hidden="true" />
      </span>
      <div className="max-w-md space-y-2">
        <h1 className="text-2xl text-foreground">{t("notFoundPage.title")}</h1>
        <p className="text-[15px] text-ink-2">{t("notFoundPage.description")}</p>
      </div>
      <Button asChild>
        <Link to="/">{t("notFoundPage.backHome")}</Link>
      </Button>
    </div>
  )
}
