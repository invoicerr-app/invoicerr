import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/hooks/use-api-query"
import * as queriesModule from "@/hooks/queries"
import { authClient } from "@/lib/auth"
import { MODULE_RELOADED_KEY } from "@/lib/module-load-reload"

import Layout from "./_layout"

/**
 * `(app)/_layout.tsx`'s own "no free seat" gate in isolation — every heavy child of
 * `AuthenticatedLayout` (sidebar, billing banner, PWA prompt, onboarding host, the real SSE
 * connection) is mocked away here: none of them is what this file's own gating logic is about, and
 * mounting them for real would mean chasing down every fetch a full app shell makes. `useSeats`
 * itself (`@/hooks/queries`) is mocked directly rather than through `fetch`, for the same reason
 * `use-document-events-sse.spec.tsx` mocks `useSse` rather than a real `EventSource`.
 */
vi.mock("@/lib/auth", () => ({ authClient: { useSession: vi.fn() } }))
vi.mock("@/hooks/use-document-events-sse", () => ({ useDocumentEventsSse: vi.fn() }))
vi.mock("@/hooks/use-route-prefetch", () => ({ useRoutePrefetch: vi.fn() }))
vi.mock("@/components/sidebar", () => ({ Sidebar: () => null }))
vi.mock("@/components/billing-banner", () => ({ BillingBanner: () => null }))
vi.mock("@/components/security-banner", () => ({ SecurityBanner: () => null }))
vi.mock("@/components/pwa-install-prompt", () => ({ PwaInstallPrompt: () => null }))
vi.mock("@/components/onboarding", () => ({
  OnboardingDialogProvider: ({ children }: { children: React.ReactNode }) => children,
  OnboardingDialogHost: () => null,
}))
vi.mock("@/hooks/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/queries")>()
  return { ...actual, useLegalStatus: vi.fn(), useSeats: vi.fn(), useLegalDocuments: vi.fn() }
})

const mockedUseSession = vi.mocked(authClient.useSession)
const mockedUseLegalStatus = vi.mocked(queriesModule.useLegalStatus)
const mockedUseSeats = vi.mocked(queriesModule.useSeats)
const mockedUseLegalDocuments = vi.mocked(queriesModule.useLegalDocuments)

// `useCompanies()` (`@/hooks/queries`) is NOT mocked above, on purpose: it reads `activeCompanyId`
// straight off the SAME `authClient.useSession()` payload this spec already controls via
// `mockedUseSession`, the real hook's own header explains why (rides along on the backend's
// `customSession` plugin, no extra request). `activeCompanyId`/`companies` below give every test in
// the "no-free-seat gate" describe block below an existing, active company, the same "a company
// already exists" state the gate's own tests were written against before issue #535 taught this file
// that a company-less session is also possible. See the dedicated
// "no active company yet" describe block further down for that other state.
const SESSION = {
  user: { id: "user-1" },
  activeCompanyId: "company-1",
  companies: [{ id: "company-1", name: "Acme", role: "OWNER" }],
}

/** A settled, non-blocking legal check — every test below is about the SEATS gate, not this one. */
function legalStatusResult() {
  return {
    data: { requiresAcceptance: false, pending: [] },
    isPending: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof queriesModule.useLegalStatus>
}

function seatsResult(overrides: Partial<ReturnType<typeof queriesModule.useSeats>>) {
  return {
    data: undefined,
    isPending: false,
    isError: false,
    error: null,
    ...overrides,
  } as unknown as ReturnType<typeof queriesModule.useSeats>
}

/** Defaults to "still in flight" — `useLegalLinks()`'s own "assume yes" reasoning for `data ===
 *  undefined` means every test that doesn't care about the footer one way or the other keeps seeing
 *  it, the same as when this hook wasn't mocked at all. */
function legalDocumentsResult(overrides: Partial<ReturnType<typeof queriesModule.useLegalDocuments>> = {}) {
  return {
    data: undefined,
    isPending: true,
    isError: false,
    error: null,
    ...overrides,
  } as unknown as ReturnType<typeof queriesModule.useLegalDocuments>
}

function renderLayout() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/dashboard" element={<div data-cy="dashboard-content">Dashboard</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("(app)/_layout — no-free-seat gate", () => {
  // `SidebarProvider` (`@/components/ui/sidebar`, mounted by `AuthenticatedLayout` — not itself
  // mocked, unlike the app's own `Sidebar`) reads `matchMedia` via `useIsMobile` — jsdom implements
  // none of it. Same stub as `office-svg.spec.tsx`'s own.
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    mockedUseLegalDocuments.mockReturnValue(legalDocumentsResult())
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("lets a later module load error reload the page again once the layout is on screen", () => {
    sessionStorage.setItem(MODULE_RELOADED_KEY, "1")
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({}))

    renderLayout()

    expect(sessionStorage.getItem(MODULE_RELOADED_KEY)).toBeNull()
  })

  it("renders nothing while the seats query is still in flight — no flash of the authenticated shell", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({ isPending: true }))

    const { container } = renderLayout()

    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument()
    expect(screen.queryByText(/waiting/i)).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })

  it("does not fail open on a genuine seats-query error — a transient 500 never waves an over-capacity member through", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(
      seatsResult({ isError: true, error: new ApiError(500, "Internal Server Error") }),
    )

    renderLayout()

    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument()
  })

  it("shows a visible retry screen (not a blank shell) once a genuine seats-query error settles", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    const refetch = vi.fn()
    mockedUseSeats.mockReturnValue(
      seatsResult({ isError: true, error: new ApiError(500, "Internal Server Error"), refetch }),
    )

    renderLayout()

    expect(screen.getByTestId("seat-check-error-screen")).toBeVisible()
    const retryButton = screen.getByTestId("seat-check-error-retry")
    expect(retryButton).toBeVisible()

    fireEvent.click(retryButton)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it("a 404 (self-hosted, no billing at all) is treated as 'no seat gate', not as an error to block on", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({ isError: true, error: new ApiError(404, "Not Found") }))

    renderLayout()

    expect(screen.getByTestId("dashboard-content")).toBeInTheDocument()
  })

  // Product decision 2026-11-13: a member with no seat cannot even read. The backend refuses the
  // seats view itself with `403 { code: SEAT_REQUIRED }`, and that answer is what triggers the takeover.
  it("shows the full-screen 'not enough seats' takeover when the seats view answers SEAT_REQUIRED", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(
      seatsResult({
        isError: true,
        error: new ApiError(403, "Your company does not have enough seats", { code: "SEAT_REQUIRED" }),
      }),
    )

    renderLayout()

    expect(screen.getByTestId("not-enough-seats-screen")).toHaveTextContent(
      "Your company doesn't have enough seats",
    )
    expect(screen.getByTestId("not-enough-seats-sign-out")).toBeVisible()
    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument()
    expect(screen.queryByTestId("seat-check-error-screen")).not.toBeInTheDocument()
  })

  it("keeps the retry screen for any other 403 on the seats view", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(
      seatsResult({ isError: true, error: new ApiError(403, "Forbidden", { code: "SOMETHING_ELSE" }) }),
    )

    renderLayout()

    expect(screen.getByTestId("seat-check-error-screen")).toBeVisible()
    expect(screen.queryByTestId("not-enough-seats-screen")).not.toBeInTheDocument()
  })

  it("also takes over when an older backend still lists the current user as waiting", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(
      seatsResult({
        data: {
          seats: 1,
          members: [],
          waiting: [
            {
              userId: SESSION.user.id,
              email: "late@acme.org",
              firstname: "Late",
              lastname: "Arrival",
              role: "MEMBER",
              seatIndex: null,
              joinedAt: "2026-11-13T00:00:00.000Z",
            },
          ],
        },
      }),
    )

    renderLayout()

    expect(screen.getByTestId("not-enough-seats-screen")).toBeVisible()
    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument()
  })

  it("once the seats query resolves with nobody waiting, the authenticated shell renders normally", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({ data: { seats: 3, members: [], waiting: [] } }))

    renderLayout()

    expect(screen.getByTestId("dashboard-content")).toBeInTheDocument()
  })

  it("puts a skip link first in the shell, which moves focus to the page content", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({ data: { seats: 3, members: [], waiting: [] } }))

    const { container } = renderLayout()

    const link = screen.getByRole("link", { name: "Skip to content" })
    expect(container.querySelector("a[href], button, input, [tabindex]")).toBe(link)

    fireEvent.click(link)
    expect(document.activeElement).toBe(container.querySelector("#main-content"))
    expect(document.activeElement).toContainElement(screen.getByTestId("dashboard-content"))
  })
})

/**
 * Issue #535: a freshly signed-up user has a real session but no company yet, `activeCompanyId: null`
 * (better-auth's own `customSession` plugin, `lib/auth.ts`) until the onboarding dialog's own
 * `POST /api/companies` succeeds. `GET /api/billing/seats` answers 403 for exactly that state
 * (`@ActiveCompany()`, proven live against a local stack, this issue's own repro) - before this fix,
 * the gate treated that 403 the same as any other genuine error and rendered
 * `SeatCheckErrorScreen`, which blocked the app shell (and the onboarding dialog it hosts) forever for
 * every such user. The fix is `useSeats` staying disabled, and the gate staying inert, for as long as
 * `activeCompanyId` is `null` - these tests fail against the pre-fix gate, which blocked or error-
 * screened this exact state.
 */
describe("(app)/_layout - no active company yet (issue #535)", () => {
  const COMPANYLESS_SESSION = { user: { id: "user-1" }, activeCompanyId: null, companies: [] }

  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    mockedUseLegalDocuments.mockReturnValue(legalDocumentsResult())
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("never enables the seats query while there is no active company", () => {
    mockedUseSession.mockReturnValue({ data: COMPANYLESS_SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({ isPending: true }))

    renderLayout()

    // `useSeats(enabled)` is called with `enabled` as its sole argument (`use-seats.ts`) - asserting
    // on the call itself, not merely on its (mocked) return value, is what actually proves the gate
    // stopped CALLING the seats endpoint for this session, not just that it stopped reacting to one
    // particular mocked response.
    expect(mockedUseSeats).toHaveBeenCalledWith(false)
  })

  it("reaches the authenticated shell even while the (disabled) seats query never settles", () => {
    mockedUseSession.mockReturnValue({ data: COMPANYLESS_SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    // A disabled TanStack Query never leaves `isPending: true` on its own - this is the shape it
    // actually returns, and the gate must not wait on it regardless.
    mockedUseSeats.mockReturnValue(seatsResult({ isPending: true }))

    renderLayout()

    expect(screen.getByTestId("dashboard-content")).toBeInTheDocument()
    expect(screen.queryByTestId("seat-check-error-screen")).not.toBeInTheDocument()
  })

  it("never shows the seat-check error screen even if a stale seats response is somehow errored", () => {
    mockedUseSession.mockReturnValue({ data: COMPANYLESS_SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(
      seatsResult({ isError: true, error: new ApiError(403, "No active company selected") }),
    )

    renderLayout()

    expect(screen.queryByTestId("seat-check-error-screen")).not.toBeInTheDocument()
    expect(screen.getByTestId("dashboard-content")).toBeInTheDocument()
  })

  it("enables the seats query again, and the gate applies again, once a company becomes active", () => {
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({ isPending: true }))

    renderLayout()

    expect(mockedUseSeats).toHaveBeenCalledWith(true)
    // Pending again, this time for real (the query IS enabled): the shell must not render yet.
    expect(screen.queryByTestId("dashboard-content")).not.toBeInTheDocument()
  })
})

/**
 * The permanent legal-links `<footer>` — the wrapper this task added a border/padding to. It must
 * disappear along with its contents on a self-hosted instance, not sit there as an empty bordered
 * strip once `<LegalLinks/>` itself renders `null` (see `legal-links.tsx#useLegalLinks`'s own header
 * for why the border/padding living on the wrapper, not on what it contains, made that possible).
 */
describe("(app)/_layout — the legal-links footer", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    mockedUseSession.mockReturnValue({ data: SESSION, isPending: false } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({ data: { seats: 3, members: [], waiting: [] } }))
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("renders no <footer> at all once a self-hosted instance's catalogue settles empty", () => {
    mockedUseLegalDocuments.mockReturnValue(
      legalDocumentsResult({ data: { saasMode: false, demoMode: false, demo: null, documents: [] } }),
    )

    const { container } = renderLayout()

    expect(screen.getByTestId("dashboard-content")).toBeInTheDocument()
    expect(container.querySelector("footer")).not.toBeInTheDocument()
    expect(screen.queryByTestId("legal-links")).not.toBeInTheDocument()
  })

  it("renders the <footer> with its links once the catalogue carries at least one document", () => {
    mockedUseLegalDocuments.mockReturnValue(
      legalDocumentsResult({
        data: {
          saasMode: true,
          demoMode: false,
          demo: null,
          documents: [
            {
              slug: "terms-of-service",
              title: "Terms of Service",
              version: "1",
              effectiveDate: "2026-09-20",
              sidebarPosition: 0,
              content: "…",
              language: "en",
              availableLanguages: ["en"],
            },
          ],
        },
      }),
    )

    const { container } = renderLayout()

    expect(container.querySelector("footer")).toBeInTheDocument()
    expect(screen.getByTestId("legal-links")).toBeInTheDocument()
    expect(screen.getByTestId("legal-link-terms-of-service")).toBeInTheDocument()
  })
})

/**
 * The public `/signature/:token` path (`ALLOWED_PATHS`) never reads `session`/`legalStatus`/
 * `seatsView` — regression for issue #380: `useSession()` refetches on its own (better-auth
 * revalidates on window focus), so `isPending` flips back to `true` long after the first load, not
 * only during it. The gate used to check `isPending` BEFORE the allowed-path branch, so every such
 * refetch blanked (`return null`) this page for one render and then REMOUNTED it on the next —
 * wiping whatever step/code a visitor was mid-entry on every tab-back.
 */
describe("(app)/_layout — the public signature path ignores session-refetch churn", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  function renderSignaturePath(sessionIsPending: boolean) {
    mockedUseSession.mockReturnValue({ data: null, isPending: sessionIsPending } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({}))

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/signature/abc123"]}>
          <Routes>
            <Route element={<Layout />}>
              <Route
                path="/signature/:token"
                element={<div data-cy="signature-page-content">Signature</div>}
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it("stays mounted while a background session refetch is in flight (isPending: true)", () => {
    renderSignaturePath(true)
    expect(screen.getByTestId("signature-page-content")).toBeInTheDocument()
  })

  it("renders identically once that refetch settles — the path never depended on it either way", () => {
    renderSignaturePath(false)
    expect(screen.getByTestId("signature-page-content")).toBeInTheDocument()
  })
})

describe("(app)/_layout — the authenticated shell survives a session refetch", () => {
  // The only block here that renders the REAL authenticated shell rather than a gate returning
  // null, so it is the only one that reaches the sidebar's mobile-breakpoint hook — jsdom ships no
  // `matchMedia`, and without this stub the shell throws before any assertion can run.
  beforeAll(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  /** A session that is already known, with a refetch in flight on top of it — the exact shape
   *  better-auth produces on every window focus: `data` still populated, `isPending` back to true. */
  function renderShell(sessionIsPending: boolean) {
    mockedUseSession.mockReturnValue({
      data: { user: { id: "u1" } },
      isPending: sessionIsPending,
    } as never)
    mockedUseLegalStatus.mockReturnValue(legalStatusResult())
    mockedUseSeats.mockReturnValue(seatsResult({}))
    mockedUseLegalDocuments.mockReturnValue(legalDocumentsResult())

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/dashboard"]}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/dashboard" element={<div data-cy="shell-content">Dashboard</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it("keeps the shell mounted while a background session refetch is in flight", () => {
    renderShell(true)
    expect(screen.getByTestId("shell-content")).toBeInTheDocument()
  })

  it("renders the same shell once that refetch settles", () => {
    renderShell(false)
    expect(screen.getByTestId("shell-content")).toBeInTheDocument()
  })
})
