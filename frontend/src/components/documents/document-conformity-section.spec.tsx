import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { computeConformityVerdict } from "./conformity-verdict"
import { ConformityBadge, ConformityTimeline } from "./document-conformity-section"
import type { DocumentAuthorityEvent } from "./types"

/**
 * The Cypress spec 31 fictional PDP channel only ever produces a `send_failed` (no real deposit — see
 * that spec's own header), so there is no e2e-reachable way to put real conformity events on screen.
 * This file is the fallback — a genuine `@testing-library/react` RENDER of the presentational
 * timeline/badge with HARDCODED events, the first component-render test in this codebase
 * (vite.config.ts's own jsdom environment
 * and `src/test/setup.ts` were already provisioned for exactly this, just never exercised before).
 */

function event(overrides: Partial<DocumentAuthorityEvent> = {}): DocumentAuthorityEvent {
  return {
    id: "evt-1",
    providerId: "pdp",
    statusCode: "fr:200",
    statusText: "Déposée (validée)",
    reason: null,
    observedAt: "2026-08-29T10:00:05.118541Z",
    ...overrides,
  }
}

describe("computeConformityVerdict — pure", () => {
  it("accepted once fr:202 is present, even alongside earlier intermediate codes", () => {
    const events = [event({ id: "1", statusCode: "fr:200" }), event({ id: "2", statusCode: "fr:202" })]
    expect(computeConformityVerdict(events)).toBe("accepted")
  })

  it("rejected once fr:213 is present", () => {
    const events = [event({ id: "1", statusCode: "fr:200" }), event({ id: "2", statusCode: "fr:213" })]
    expect(computeConformityVerdict(events)).toBe("rejected")
  })

  it("pending while only intermediate codes have been observed", () => {
    const events = [event({ id: "1", statusCode: "fr:200" }), event({ id: "2", statusCode: "fr:201" })]
    expect(computeConformityVerdict(events)).toBe("pending")
  })

  it("gaveUp once the synthetic poll:gave-up event is present", () => {
    const events = [event({ id: "1", statusCode: "fr:200" }), event({ id: "2", statusCode: "poll:gave-up" })]
    expect(computeConformityVerdict(events)).toBe("gaveUp")
  })

  it("a KSeF-shaped code (pl:200) is accepted, and (pl:415) is rejected", () => {
    expect(computeConformityVerdict([event({ statusCode: "pl:200" })])).toBe("accepted")
    expect(computeConformityVerdict([event({ statusCode: "pl:415" })])).toBe("rejected")
  })

  // A report:blocked/report:failed event is its OWN verdict, deliberately
  // never "rejected": the INVOICE was never refused, only its post-issuance data report has a
  // problem — see DECLARATION_ISSUE_CODES's own header.
  it("declarationIssue once report:blocked is present — never conflated with a real rejection", () => {
    expect(computeConformityVerdict([event({ providerId: "nav", statusCode: "report:blocked" })])).toBe(
      "declarationIssue",
    )
  })

  it("declarationIssue once report:failed is present", () => {
    expect(computeConformityVerdict([event({ providerId: "mydata", statusCode: "report:failed" })])).toBe(
      "declarationIssue",
    )
  })
})

describe("<ConformityTimeline> — hardcoded events, REAL render", () => {
  it("shows every event's label and date, never the platform's raw code", () => {
    const events = [
      event({ id: "e1", statusCode: "fr:200", statusText: "Déposée (validée)" }),
      event({ id: "e2", statusCode: "fr:202", statusText: "Reçue par la plateforme" }),
    ]
    render(<ConformityTimeline events={events} />)

    expect(screen.getByTestId("document-conformity-event-e1")).toHaveTextContent("Déposée (validée)")
    expect(screen.getByTestId("document-conformity-event-e2")).toHaveTextContent("Reçue par la plateforme")
    for (const code of screen.getAllByTestId("document-conformity-event-code")) {
      expect(code).not.toBeVisible()
    }
  })

  it("names an event the platform sent without a label in words, not by its code", () => {
    render(<ConformityTimeline events={[event({ id: "e1", statusCode: "fr:205", statusText: null })]} />)
    expect(screen.getByTestId("document-conformity-event-text")).toHaveTextContent(
      "Status update from the platform",
    )
    expect(screen.getByTestId("document-conformity-event-code")).not.toBeVisible()
  })

  it("renders the REAL fr:213 reason captured live (2026-09-01)", () => {
    const reason =
      "Element 'ram:Content' must occur exactly 1 times. ... " +
      "BR-FR-05/BT-22 : La mention relative aux frais de recouvrement (code PMT) est absente. " +
      "Elle est obligatoire dans les notes (BG-1)."
    const events = [event({ id: "e1", statusCode: "fr:213", statusText: "Rejetée", reason })]
    render(<ConformityTimeline events={events} />)

    expect(screen.getByTestId("document-conformity-event-text")).toHaveTextContent("Rejetée")
    expect(screen.getByTestId("document-conformity-event-reason")).toHaveTextContent("BG-1")
  })

  it("never renders a reason line for an event that carries none", () => {
    render(<ConformityTimeline events={[event({ id: "e1", reason: null })]} />)
    expect(screen.queryByTestId("document-conformity-event-reason")).not.toBeInTheDocument()
  })
})

describe("<ConformityBadge> — hardcoded events, REAL render", () => {
  it("shows 'Validated by the platform' once accepted", () => {
    render(<ConformityBadge events={[event({ statusCode: "fr:202" })]} />)
    expect(screen.getByTestId("document-conformity-badge")).toHaveTextContent("Validated by the platform")
  })

  it("shows 'Rejected' once rejected", () => {
    render(<ConformityBadge events={[event({ statusCode: "fr:213" })]} />)
    expect(screen.getByTestId("document-conformity-badge")).toHaveTextContent("Rejected")
  })

  it("shows 'Awaiting verdict' while pending", () => {
    render(<ConformityBadge events={[event({ statusCode: "fr:200" })]} />)
    expect(screen.getByTestId("document-conformity-badge")).toHaveTextContent("Awaiting verdict")
  })

  it("shows 'Abandoned' once gave up", () => {
    render(<ConformityBadge events={[event({ statusCode: "poll:gave-up" })]} />)
    expect(screen.getByTestId("document-conformity-badge")).toHaveTextContent("Abandoned")
  })

  it("renders nothing at all for an empty event list", () => {
    render(<ConformityBadge events={[]} />)
    expect(screen.queryByTestId("document-conformity-badge")).not.toBeInTheDocument()
  })
})

describe("a blocked declaration marked not required", () => {
  const blocked = event({ id: "1", providerId: "fr-pa", statusCode: "report:blocked", subjectKey: "p1" })
  const settled = event({ id: "2", providerId: "fr-pa", statusCode: "report:not-required", subjectKey: "p1" })

  it("no longer reads as a declaration issue", () => {
    expect(computeConformityVerdict([settled, blocked])).toBe("notRequired")
  })

  it("leaves another payment's block standing", () => {
    const other = event({ id: "3", providerId: "fr-pa", statusCode: "report:blocked", subjectKey: "p2" })
    expect(computeConformityVerdict([settled, blocked, other])).toBe("declarationIssue")
  })
})

describe("a declaration that is not required, rendered", () => {
  const settled = event({
    id: "2",
    providerId: "fr-pa",
    statusCode: "report:not-required",
    statusText: null,
    reason: "This obligation starts on 2026-09-01 at the earliest.",
    subjectKey: "p1",
  })

  it("shows the badge without striking its label through", () => {
    render(<ConformityBadge events={[settled]} />)
    expect(screen.getByText("Declaration not required")).not.toHaveClass("line-through")
  })

  it("names the timeline entry and shows its reason as ordinary text", () => {
    render(<ConformityTimeline events={[settled]} />)
    expect(screen.getByTestId("document-conformity-event-text")).toHaveTextContent("Declaration not required")
    expect(screen.getByTestId("document-conformity-event-reason")).toHaveClass("text-muted-foreground")
  })

  it("drops the failure of a settled subject too", () => {
    const failed = event({ id: "3", providerId: "fr-pa", statusCode: "report:failed", subjectKey: "p1" })
    expect(computeConformityVerdict([settled, failed])).toBe("notRequired")
    expect(computeConformityVerdict([failed])).toBe("declarationIssue")
  })
})

describe("a declaration that is not required", () => {
  const notRequired = event({
    providerId: "fr-pa",
    statusCode: "report:not-required",
    statusText: null,
    reason: "Nothing was sent: this payment was marked as already declared.",
  })

  it("has its own verdict, never a declaration issue", () => {
    expect(computeConformityVerdict([notRequired])).toBe("notRequired")
    expect(computeConformityVerdict([notRequired, event({ id: "2", statusCode: "report:blocked" })])).toBe(
      "declarationIssue",
    )
  })

  it("shows its reason in a neutral tone", () => {
    render(<ConformityTimeline events={[notRequired]} />)

    expect(screen.getByTestId("document-conformity-event-reason")).toHaveClass("text-muted-foreground")
    expect(screen.getByTestId("document-conformity-event-text")).not.toHaveClass(
      "text-destructive-soft-foreground",
    )
  })
})

describe("the reason of an entry that is not required", () => {
  it.each(["This obligation starts on 2026-09-01 at the earliest.", "This obligation starts on 2027-09-01."])(
    "keeps the server's own sentence: %s",
    (reason) => {
      render(<ConformityTimeline events={[event({ statusCode: "report:not-required", reason })]} />)
      expect(screen.getByTestId("document-conformity-event-reason")).toHaveTextContent(reason)
      expect(screen.getByTestId("document-conformity-event-reason")).not.toHaveTextContent("already declared")
    },
  )
})

describe("a declaration retried or marked as done", () => {
  const failed = event({ id: "1", providerId: "fr-pa", statusCode: "report:failed", subjectKey: "p1" })
  const later = (statusCode: string) =>
    event({ id: "2", providerId: "fr-pa", statusCode, subjectKey: "p1", observedAt: "2099-01-01T00:00:00Z" })

  it.each(["report:retried", "SUBMITTED", "report:marked-done"])("leaves the issue after %s", (code) => {
    expect(computeConformityVerdict([later(code), failed])).not.toBe("declarationIssue")
  })

  it("is an issue again when the retry fails", () => {
    const retried = event({ id: "2", providerId: "fr-pa", statusCode: "report:retried", subjectKey: "p1" })
    const again = { ...later("report:blocked"), id: "3" }
    expect(computeConformityVerdict([again, retried, failed])).toBe("declarationIssue")
  })
})
