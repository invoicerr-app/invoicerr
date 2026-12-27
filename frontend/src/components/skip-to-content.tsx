import type * as React from "react"
import { useTranslation } from "react-i18next"
import { useLocation } from "react-router"

import { isNewDocumentPath } from "@/components/mobile-tab-bar"
import { cn } from "@/lib/utils"

const MAIN_CONTENT_ID = "main-content"

/** First stop of the Tab order: visible only when focused, it jumps over the navigation. */
export const SkipToContentLink = () => {
  const { t } = useTranslation()

  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      data-cy="skip-to-content"
      className="sr-only focus-ring focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-popover focus:px-4 focus:py-2 focus:shadow-pop"
      // Focus the target without writing a hash into the router's URL.
      onClick={(event) => {
        event.preventDefault()
        document.getElementById(MAIN_CONTENT_ID)?.focus()
      }}
    >
      {t("sidebar.skipToContent")}
    </a>
  )
}

/** The scrolling content area of the app shell, and the skip link's target. */
export const MainContent = ({ children }: { children: React.ReactNode }) => {
  const { pathname } = useLocation()

  return (
    <section
      id={MAIN_CONTENT_ID}
      tabIndex={-1}
      className={cn(
        "h-full overflow-y-auto overflow-x-hidden md:pb-0",
        !isNewDocumentPath(pathname) && "pb-20",
      )}
    >
      {children}
    </section>
  )
}
