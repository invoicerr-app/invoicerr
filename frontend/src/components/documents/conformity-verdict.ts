import type { TFunction } from "i18next"

import type { DocumentAuthorityEvent } from "./types"

/**
 * The outcomes of post-deposit conformity tracking, and the two PURE readers every consumer
 * (the section, the list indicator, and `use-document-types.ts#useDocumentAuthorityEvents`'s polling
 * decision) computes from. Framework-free on purpose: it lives apart from the React section so a
 * data hook never has to import a component module.
 */

export type ConformityVerdict =
  "accepted" | "rejected" | "gaveUp" | "pending" | "declarationIssue" | "notRequired"

/** The two REAL PDP codes proved live (`superpdp-conformity.live.spec.ts`, 2026-09-01):
 *  fr:202 ("Received by the platform") is the platform's own final ACCEPTANCE; fr:213 ("Rejected") is
 *  its own final refusal. `pl:200`/any `pl:4xx`/`pl:5xx` mirror the SAME `{code}` convention the
 *  backend's own `ksef-status-poller.ts` borrows (gated — see that file's own honesty note). A new
 *  provider's own terminal codes are added HERE, in this one place, the same "one more entry" shape
 *  `document-status-badge.tsx`'s own `TONE_PATTERNS` already holds for an arbitrary status string. */
const ACCEPTED_CODES = new Set(["fr:202"])
const REJECTED_CODES = new Set(["fr:213"])
const KSEF_CODE = /^pl:(\d+)$/

/** `reporting/report-job.ts`'s own two synthetic codes. DELIBERATELY a
 *  verdict of its OWN, never folded into `rejected`: a declaration failure/block says NOTHING about
 *  the invoice itself (it already left — see `reporting/report-on-send.ts`'s own header) — labeling
 *  it "Rejected" would falsely imply the INVOICE was refused, when only its post-issuance DATA
 *  REPORT to a tax authority has a problem. Still shown on the document LIST (same as a real
 *  rejection — see `DocumentConformityListIndicator` in the section) because it is exactly the kind
 *  of thing a company needs to notice and act on, same "never silent" principle as a rejection. */
export const DECLARATION_ISSUE_CODES = { blocked: "report:blocked", failed: "report:failed" } as const
const DECLARATION_ISSUE_CODE_SET = new Set<string>(Object.values(DECLARATION_ISSUE_CODES))

/** Nothing was sent and nothing will be: there is no verdict to wait for. */
export const DECLARATION_NOT_REQUIRED_CODE = "report:not-required"

export const DECLARATION_RETRIED_CODE = "report:retried"
export const DECLARATION_MARKED_DONE_CODE = "report:marked-done"
/** Either one means there is nothing left to send. */
const CLOSED_CODES = new Set<string>([DECLARATION_NOT_REQUIRED_CODE, DECLARATION_MARKED_DONE_CODE])
const SUCCESS_CODES = new Set(["ACCEPTED", "SUBMITTED", "copy:deposited", "copy:delivered"])

/** The server's sentence for a payment declared before it was recorded here, as it writes it. */
const ALREADY_DECLARED_REASON = "Nothing was sent: this payment was marked as already declared."

/** That one reason has a translation. The others are shown as the server wrote them. */
export function declarationReason(t: TFunction, reason: string): string {
  return reason === ALREADY_DECLARED_REASON ? t("declarations.reason.notRequired") : reason
}

/** Drops the blocked and failed events of a subject that was settled, or retried since. */
function withoutSettledIssues(events: DocumentAuthorityEvent[]): DocumentAuthorityEvent[] {
  const subjectOf = (e: DocumentAuthorityEvent) => `${e.providerId}|${e.subjectKey ?? ""}`
  const subjectsWith = (matches: (code: string) => boolean) =>
    new Set(events.filter((e) => matches(e.statusCode)).map(subjectOf))
  const settled = subjectsWith((code) => CLOSED_CODES.has(code) || SUCCESS_CODES.has(code))
  const rejected = subjectsWith((code) => code === "REJECTED")
  const retriedSince = (issue: DocumentAuthorityEvent) =>
    events.some(
      (e) =>
        e.statusCode === DECLARATION_RETRIED_CODE &&
        subjectOf(e) === subjectOf(issue) &&
        e.observedAt > issue.observedAt,
    )
  return events.filter(
    (e) =>
      !isDeclarationIssue(e.statusCode) ||
      !(settled.has(subjectOf(e)) || (retriedSince(e) && !rejected.has(subjectOf(e)))),
  )
}

function isAccepted(code: string): boolean {
  if (ACCEPTED_CODES.has(code)) return true
  const ksef = KSEF_CODE.exec(code)
  return ksef ? Number(ksef[1]) === 200 : false
}

function isRejected(code: string): boolean {
  if (REJECTED_CODES.has(code)) return true
  const ksef = KSEF_CODE.exec(code)
  return ksef ? Number(ksef[1]) >= 400 : false
}

function isDeclarationIssue(code: string): boolean {
  return DECLARATION_ISSUE_CODE_SET.has(code)
}

/**
 * Pure: no events at all is deliberately NOT one of these outcomes (the caller, the section
 * itself, renders nothing at all for an empty list, the same "no permanently-empty block" choice
 * `document-archive-section.tsx` already makes). Order matters: `gaveUp`/`declarationIssue`/`rejected`
 * are checked before `accepted` so a document that somehow carries both a stale intermediate code and
 * a later terminal one always reads by its OWN terminal fact, never an earlier, superseded one.
 */
export function computeConformityVerdict(allEvents: DocumentAuthorityEvent[]): ConformityVerdict {
  const events = withoutSettledIssues(allEvents)
  const outcomes = events.filter((e) => e.statusCode !== DECLARATION_RETRIED_CODE)
  if (outcomes.length > 0 && outcomes.every((e) => CLOSED_CODES.has(e.statusCode))) {
    return "notRequired"
  }
  if (events.some((e) => e.statusCode === "poll:gave-up")) return "gaveUp"
  if (events.some((e) => isDeclarationIssue(e.statusCode))) return "declarationIssue"
  if (events.some((e) => isRejected(e.statusCode))) return "rejected"
  if (events.some((e) => isAccepted(e.statusCode))) return "accepted"
  return "pending"
}
