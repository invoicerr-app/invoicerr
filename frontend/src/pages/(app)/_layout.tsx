import { TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Navigate, Outlet, useLocation } from "react-router"
import { OfflineBanner } from "@/components/offline-banner"
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"

import { BillingBanner } from "@/components/billing-banner"
import { DemoBanner } from "@/components/demo-banner"
import { ErrorTrackingConsentController } from "@/components/error-tracking-consent"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { LegalLinks, useLegalLinks } from "@/components/legal-links"
import { isNewDocumentPath, MobileTabBar } from "@/components/mobile-tab-bar"
import { OnboardingDialogHost, OnboardingDialogProvider } from "@/components/onboarding"
import { PageHeaderProvider, usePageHeaderContext } from "@/components/page-header-provider"
import { PwaInstallPrompt } from "@/components/pwa-install-prompt"
import { Sidebar } from "@/components/sidebar"
import { NotEnoughSeatsScreen } from "@/components/not-enough-seats-screen"
import { useDocumentEventsSse } from "@/hooks/use-document-events-sse"
import { useApplyAccountLocale } from "@/hooks/use-apply-account-locale"
import { useRoutePrefetch } from "@/hooks/use-route-prefetch"
import { ApiError, apiErrorCode } from "@/hooks/use-api-query"
import { useCompanies, useLegalStatus, useSeats } from "@/hooks/queries"
import { SEAT_REQUIRED_CODE } from "@/lib/api-error-codes"
import { useSessionUser } from "@/hooks/use-session-user"
import { cn } from "@/lib/utils"

const ALLOWED_PATHS = ["/signature/[^/]+"]

const MAIN_CONTENT_ID = "main-content"

/** First stop of the Tab order: visible only when focused, it jumps over the navigation. */
const SkipToContentLink = () => {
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

const PageHeaderTitle = () => {
  const { title, icon } = usePageHeaderContext()

  if (!title) return null

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {icon && <span className="text-muted-foreground [&>svg]:size-5 md:[&>svg]:size-6">{icon}</span>}
      <h1 className="truncate text-[26px] leading-tight text-foreground md:text-[30px]">{title}</h1>
    </div>
  )
}

/**
 * Issue #512 - `UnauthenticatedLayout`'s own header bar, but skipped ENTIRELY once
 * `PageHeaderTitle` has nothing to show (pages set a title and an icon, nothing else) - the one
 * route this layout serves today (`/signature/:token`, `ALLOWED_PATHS` below) never calls
 * `useSetPageHeader`, so the bar rendered a bare `p-4 border-b` strip with nothing in it. That
 * empty 33px (padding + border) sat directly above `PublicPageShell`'s OWN header on every load,
 * and was measured as part of why the next required step on the signing page needed a scroll to
 * reach on common laptop heights - the shell's `h-dvh` sized itself against the full viewport while
 * this layout's own nested `h-full`/`overflow-y-auto` chain had already spent 33px of it here.
 * Conditional rather than a flat removal: a future path added to `ALLOWED_PATHS` that DOES set a
 * title keeps its bar.
 */
const UnauthenticatedHeader = () => {
  const { title } = usePageHeaderContext()

  if (!title) return null

  return (
    <header className="p-4 bg-header border-b flex items-center gap-4">
      <PageHeaderTitle />
    </header>
  )
}

/**
 * Rendered in place of the whole app shell when the no-free-seat gate's own query (`useSeats` below)
 * settles into a genuine error (a transient 500, a network drop) rather than the 404 that means "no
 * billing here at all". Blocking on `null` forever with nothing on screen left a member with no way
 * to tell "still loading" from "broken", and no recourse short of a manual page reload — this gives
 * them the same "what happened, try again" shape every other failed fetch in the app already gets.
 */
const SeatCheckErrorScreen = ({ onRetry }: { onRetry: () => void }) => {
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

const AuthenticatedLayout = ({ accountLocale }: { accountLocale?: string | null }) => {
  // Mounted exactly ONCE, for the whole authenticated app: opens
  // the SSE connection (documents.controller.ts's `events` route) the moment a session exists, and
  // invalidates whichever document queries a status/conformity change concerns, regardless of which
  // screen the user currently has open. See that hook's own header for the full reasoning.
  useDocumentEventsSse()

  // The account's own language preference wins over whatever this browser had already guessed —
  // mounted here, once, so it applies to every authenticated screen regardless of which one this
  // session happens to land on first (`use-apply-account-locale.ts`'s own header for the full
  // reasoning; the Preferences screen also calls it directly, for the case where THAT screen is all
  // that's under test/rendered on its own).
  useApplyAccountLocale(accountLocale)

  // Signed-in only: on a public page it would pull the whole app for an anonymous visitor.
  useRoutePrefetch()
  const { pathname } = useLocation()

  // Decides whether the footer strip below even exists — see that element's own comment for why a
  // `<footer>` wrapper can't just contain `<LegalLinks/>` and rely on it rendering `null`.
  const hasLegalLinks = useLegalLinks().length > 0

  return (
    <OnboardingDialogProvider>
      <SidebarProvider>
        <SkipToContentLink />
        <PageHeaderProvider>
          <section className="flex flex-col min-h-screen h-screen max-h-screen w-full max-w-screen overflow-y-auto overflow-x-hidden">
            <main className="flex flex-1 h-full w-full max-w-screen overflow-y-auto overflow-x-hidden">
              <Sidebar />
              <section className="flex flex-col flex-1 h-full w-full max-w-screen overflow-hidden">
                <OfflineBanner />
                <DemoBanner />
                <BillingBanner />
                <ErrorTrackingConsentController />
                <header className="flex min-h-16 items-center gap-3 px-4 pt-4 pb-1 md:px-6 md:pt-6">
                  <SidebarTrigger className="-ms-1.5 hidden text-muted-foreground md:inline-flex" />
                  <PageHeaderTitle />
                </header>
                <section
                  id={MAIN_CONTENT_ID}
                  tabIndex={-1}
                  className={cn(
                    "h-full overflow-y-auto overflow-x-hidden md:pb-0",
                    !isNewDocumentPath(pathname) && "pb-20",
                  )}
                >
                  <Outlet />
                </section>
                {/* Signed-in users had no route back to the terms they accepted (or any other legal
                    document) once past the sign-in/sign-up screens — those are the only other place
                    `<LegalLinks/>` renders. A thin, permanent line here (a flex sibling of `header`
                    above, outside the scrolling section) beats a settings tab or an account-page
                    entry: it never depends on a signed-in person thinking to go looking, it reaches
                    every screen without an extra click, and — unlike a version tucked inside the
                    Outlet's own scroll container above — it can never end up scrolled out of view
                    with the page content. `overflow-hidden` on this row's own flex parent plus
                    `min-h-0`/auto-shrink on the scrolling section above (its `overflow-y-auto`
                    already gives it that) means adding this row shrinks the scrollable area by
                    exactly its own height instead of pushing the app shell taller than the
                    viewport — the same mechanism that already lets `header` coexist with it.

                    Rendered only when `hasLegalLinks` — a self-hosted instance's catalogue is empty,
                    and `<LegalLinks/>` would render `null` inside it: the border-top and padding live
                    on THIS element, not on what it contains, so leaving the `<footer>` unconditional
                    would still draw an empty bordered strip under every authenticated page with
                    nothing in it to explain why it's there. */}
                {hasLegalLinks && (
                  <footer className="shrink-0 border-t px-4 py-2">
                    <LegalLinks />
                  </footer>
                )}
              </section>
            </main>
          </section>
        </PageHeaderProvider>
        {/* Fixed to the viewport bottom (see the component's own className) — mounted here, not
            inside any scrolling section, purely for readability; its positioning doesn't depend on
            where in the tree it sits. */}
        <PwaInstallPrompt />
        <MobileTabBar />
        {/* A sibling of Sidebar, not a child of it — see useOnboardingDialog's own comment: Sidebar's
            root unmounts entirely while its mobile Sheet is closed, which used to make this dialog
            unreachable on mobile no matter how it was triggered. */}
        <OnboardingDialogHost />
      </SidebarProvider>
    </OnboardingDialogProvider>
  )
}

const UnauthenticatedLayout = () => {
  return (
    <PageHeaderProvider>
      <section className="flex flex-col min-h-screen h-screen max-h-screen w-full max-w-screen overflow-y-auto overflow-x-hidden">
        <main className="flex flex-1 h-full w-full max-w-screen overflow-y-auto overflow-x-hidden">
          <section className="flex flex-col flex-1 h-full w-full max-w-screen overflow-hidden">
            <UnauthenticatedHeader />
            <section className="h-full overflow-y-auto overflow-x-hidden">
              <Outlet />
            </section>
          </section>
        </main>
      </section>
    </PageHeaderProvider>
  )
}

const Layout = () => {
  const location = useLocation()
  const { session, user, isPending } = useSessionUser()
  // `enabled: !!session` — no point asking before a session even exists, and this hook must never be
  // the thing that delays the sign-in redirect below. Always the empty/false shape outside SaaS mode
  // (`legal.service.ts#getStatus`), so this adds nothing to check for a self-hosted instance beyond
  // one extra cheap, always-200 request.
  const { data: legalStatus, isPending: legalStatusPending } = useLegalStatus(!!session)
  // Issue #535: whether `session` already carries an active company, `useCompanies()` reads it off
  // the SAME `authClient.useSession()` payload this file's own `session` above comes from (the
  // backend's `customSession` plugin, `lib/auth.ts`), so this costs no extra request and no separate
  // loading state: `activeCompanyId` rides along on `session.data` itself, never resolved later. A
  // freshly signed-up user has a real session but no company yet (before the onboarding dialog below
  // ever gets a chance to run), so `activeCompanyId` is `null` for exactly that window, and only for
  // it: it flips to a real id the moment `OnboardingDialogHost`'s own `POST /api/companies` + `switch`
  // succeeds, never before.
  const { activeCompanyId } = useCompanies()
  const hasActiveCompany = !!activeCompanyId
  // The seat gate below only means anything once a company exists to hold a seat at all, see
  // `hasActiveCompany`'s own comment. `GET /api/billing/seats` answers 403 ("No active company
  // selected", `@ActiveCompany()`) for a company-less session, which used to be the ONE error this
  // gate did not already excuse the way it excuses a self-hosted 404 below, so this exact "renders
  // nothing while pending" and "shows a full-screen error" behavior used to run for EVERY fresh
  // sign-up on a billing-enabled instance, before onboarding's own "create a company" dialog
  // (mounted only once `AuthenticatedLayout` below is reached) ever had a chance to render.
  // Proven live against a local stack (2026-09-29, this issue's own repro): `GET /api/billing/seats`
  // for a session with `activeCompanyId: null` answers `403 {"message":"No active company
  // selected"}`. Never enabling the query for that state, rather than only special-casing its error
  // the way `seatsRouteMissing` special-cases a 404, is what also stops it from ever firing in the
  // first place.
  const {
    data: seatsView,
    isPending: seatsPending,
    isError: seatsErrored,
    error: seatsError,
    refetch: refetchSeats,
  } = useSeats(!!session && hasActiveCompany)

  // A public route stays outside the app shell UNCONDITIONALLY — a signed-in staff member opening
  // a client's own signature link must see the same bare, public page a client does, never the
  // sidebar/header chrome wrapped around someone else's document. Checked before EVERY
  // session-derived gate below, `isPending` included, not only the `!session` branch (which used to
  // gate this) — `useSession()` refetches on its own accord (better-auth revalidates on window
  // focus), so `isPending` flips back to true well after the initial load, and this path never reads
  // `session`/`legalStatus`/`seatsView` for anything. Gating on it anyway blanked (`return null`) —
  // and, on the very next render, REMOUNTED — a page that has no use for a session in the first
  // place: a signature link left mid-OTP-entry, tabbed away from and back to, lost its own step,
  // its typed code, everything, on every single such refetch.
  const isAllowedPath = ALLOWED_PATHS.some((path) => location.pathname.match(new RegExp(path)))
  if (isAllowedPath) {
    return <UnauthenticatedLayout />
  }

  // `isPending && !session`, never `isPending` alone. better-auth revalidates the session on every
  // window focus, so `isPending` flips back to true long after the initial load — and blanking on it
  // returns `null` for the WHOLE authenticated shell, which unmounts everything below and remounts it
  // on the next render. An open dialog, a half-filled form, the scroll position and any in-flight
  // step are lost on every alt-tab. Once a session is in hand a revalidation is a background detail:
  // keep rendering the shell with what we already have. Only the very first load, where there is
  // genuinely nothing to render yet, waits. This is the same defect the comment above describes for
  // a public signature link, fixed there by checking `isAllowedPath` first and left standing here.
  if (isPending && !session) {
    return null
  }

  if (!session) {
    return <Navigate to="/auth/sign-in" />
  }

  // Wait for the legal check before rendering ANYTHING authenticated — without this, a user due for
  // the re-acceptance interstitial would see a flash of the real sidebar/dashboard (and mount its own
  // SSE connection via `useDocumentEventsSse` below) for the one render before this query resolves.
  // `enabled: !!session` above means this reflects a genuine fetch now that we know a session exists,
  // never a permanently-disabled query's own `isPending: true`.
  // Same shape, same reason as the session gate above: this query refetches on window focus too, and
  // blanking on a refetch that already has an answer would unmount the shell exactly as described
  // there. Only the first load, with nothing yet to decide on, holds the render back.
  if (legalStatusPending && !legalStatus) {
    return null
  }

  // SaaS-mode re-acceptance interstitial (product decision 2026-09-16): a required legal document
  // (Terms of Service / Privacy Policy) has a newer version than what this user last accepted. Blocks
  // the WHOLE app shell — no sidebar, no `<Outlet/>` — rather than a dismissible banner the way
  // `BillingBanner` handles a trial/blocked subscription: unlike that read-only state, this is meant
  // to be a binary "not until you've reviewed the update" gate, so it redirects instead of rendering
  // alongside the app. `/legal/accept` is a top-level, non-`(app)` route (this file's own `Layout`
  // wraps ONLY `(app)/*` routes — see the module header), so it renders through none of this file's
  // chrome once reached; this redirect is what actually gets a visitor there. Always `false` outside
  // SaaS mode, so this never fires on a self-hosted instance.
  if (legalStatus?.requiresAcceptance) {
    return <Navigate to="/legal/accept" replace />
  }

  // No-free-seat gate (an over-capacity company — the OWNER lowered the bought quantity below the
  // current headcount): blocks the whole app shell exactly like the legal interstitial above, but
  // renders in place rather than navigating — there is no separate route for it, just a full-screen
  // component. `seatsView` stays `undefined` on a self-hosted instance (the route genuinely 404s —
  // this app never bundles billing there) or before the fetch resolves.
  //
  // Wait for THIS query too, exactly like `legalStatusPending` above — the check below reads
  // `seatsView`, so rendering `AuthenticatedLayout` (sidebar, `<Outlet/>`, its own SSE connection)
  // while the request is still in flight was a real flash of the full app shell for an over-capacity
  // member, not merely a theoretical one. And a 404 is the ONLY error this route is allowed to mean
  // "no gate applies" for (self-hosted, billing not mounted at all) — `useSeats`'s own `retry: false`
  // means a genuine failure (a transient 500, a network drop) settles into `isError` just as fast,
  // and treating THAT the same as "no seats data, so nothing to wait for" would silently wave an
  // over-capacity member through on nothing more than a blip. Blocking here has no write-side stakes
  // either way (`billing/seat-gate.ts` enforces the real limit server-side, unconditionally) — this
  // is purely about not showing the product screen to someone the product itself would still refuse.
  //
  // A genuine (settled) error gets its own visible retry screen below rather than joining the
  // `null` branch: `null` is fine for the brief in-flight window (nothing to show yet), but an ERROR
  // is not "still loading" — rendering nothing forever left a member unable to tell the two apart,
  // with no way to recover short of a manual page reload.
  //
  // Both blocks below are gated on `hasActiveCompany` (see that constant's own comment): the whole
  // gate is a no-op, not "still loading" and not "errored", for the company-less window every fresh
  // sign-up passes through. `useSeats` is disabled for that same window (`enabled: !!session &&
  // hasActiveCompany` above), so `seatsPending` would otherwise stay permanently true (a disabled
  // TanStack Query never settles) and block the shell forever instead of letting a company-less user
  // reach `AuthenticatedLayout` below, where the onboarding dialog can actually run.
  const seatsRouteMissing = seatsErrored && seatsError instanceof ApiError && seatsError.status === 404
  // A member with no seat cannot read anything on the company (product decision 2026-11-13), the
  // seats view included: `billing/seat-gate.ts` answers `403 { code: SEAT_REQUIRED }` to that very
  // request, and that answer IS the signal for the full-screen "not enough seats" takeover. Never the
  // retry screen: retrying cannot help until an owner or admin buys or frees a seat, and a focus
  // refetch picks that up on its own.
  const seatRequired =
    seatsErrored &&
    seatsError instanceof ApiError &&
    seatsError.status === 403 &&
    apiErrorCode(seatsError) === SEAT_REQUIRED_CODE
  if (hasActiveCompany) {
    if (seatsPending) {
      return null
    }
    if (seatRequired) {
      return <NotEnoughSeatsScreen />
    }
    if (seatsErrored && !seatsRouteMissing) {
      return <SeatCheckErrorScreen onRetry={() => refetchSeats()} />
    }
  }

  // Defensive second signal: a backend that still answers the seats view to a member with no seat
  // (an older build than the read gate above) lists that member under `waiting`.
  const currentUserId = user?.id
  const isWaitingForSeat =
    !!currentUserId && !!seatsView?.waiting.some((member) => member.userId === currentUserId)
  if (isWaitingForSeat) {
    return <NotEnoughSeatsScreen />
  }

  const accountLocale = user?.locale
  return <AuthenticatedLayout accountLocale={accountLocale} />
}

export default Layout
