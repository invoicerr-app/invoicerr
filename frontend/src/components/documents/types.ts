// Mirrors backend/src/modules/documents/descriptors/types.ts. Deliberately duplicated rather than
// shared (front and back are two separate npm projects with no shared package, same as
// DocumentKindRule already did for the — now removed — compliance engine): this is a wire shape,
// not code.

import type { ServerMessage } from "@/lib/server-message"

export interface DocumentFieldOption {
  value: string
  label: string
  /** Translation key for `label`, for an option whose text comes from a country file. Without it
   *  lib/descriptor-i18n.ts derives the key from the type id, the field path and the value. */
  labelKey?: string
}

export interface DocumentFieldDescriptor {
  key: string
  /** One of the core kinds (see field-renderers/registry.ts), or a plugin-registered one. */
  kind: string
  label: string
  required?: boolean
  /** Mirrors the backend's `DocumentFieldDescriptor.requiredIfPresent` (descriptors/types.ts) — this
   *  field is required only once a named SIBLING field elsewhere in the same document is itself set
   *  (e.g. a Polish correction invoice's own `correctionReason`, required only once `correctsInvoiceId`
   *  resolves — countries/data/pl.json (section "countryFields")). A SCREEN convenience only (the visible "required"
   *  marker, field-renderers/primitive-fields.tsx's `useConditionallyRequired`) — the backend's own
   *  `validateAgainstDescriptor` is what actually enforces it, never trusted from here alone. */
  requiredIfPresent?: string
  /** Mirrors the backend's `DocumentFieldDescriptor.requiredIfAbsent` (descriptors/types.ts) — the
   *  mirror image of `requiredIfPresent` above: this field is required only once a named SIBLING
   *  field is itself NOT set (e.g. a credit note's own `reason`, required only once its `invoice`
   *  is left unset — a "free" credit note, with nothing else to explain what it is for). Same
   *  "screen convenience only" posture. */
  requiredIfAbsent?: string
  helpText?: string
  /** Translation key for `label` when the text depends on data (a country overlay); otherwise the key
   *  is derived from the type id and field path (lib/descriptor-i18n.ts). */
  labelKey?: string
  /** Same as `labelKey`, for `helpText`. */
  helpTextKey?: string
  /** Mirrors the backend's `DocumentFieldDescriptor.hideWhenEmpty` (descriptors/types.ts) — skips this
   *  field entirely (no label, no "—" placeholder) wherever a consumer honors the hint and its value
   *  is unset on this instance, instead of the otherwise-universal "always show the row" rule every
   *  other field gets. Honored by `document-list.tsx`'s secondary-info line and the detail page's
   *  header (`document-detail.tsx`); NOT by the form itself (an empty, optional input must still be
   *  visible to fill in). */
  hideWhenEmpty?: boolean
  /** Mirrors the backend's `DocumentFieldDescriptor.suggestSiblingValues` (descriptors/types.ts) -
   *  'text' only, and only inside an 'array' row's own `fields`: opts THIS row subfield into a plain
   *  HTML5 `<datalist>` of values already typed for the SAME subfield on OTHER rows of the SAME
   *  array (`field-renderers/primitive-fields.tsx#SiblingSuggestionsDatalist`). An explicit opt-in, never
   *  inferred from "any 'text' subfield inside an array" - the mechanism is generic, but the UX
   *  change is real and unrequested on a type that never asked for it. Set ONLY on the quote's own
   *  `option` line subfield today (issue #373). Absent/false: no datalist, unchanged render. */
  suggestSiblingValues?: true
  /** Mirrors the backend's `DocumentFieldDescriptor.suggestedValues` (descriptors/types.ts) - 'text'
   *  only: a fixed list offered through the same `<datalist>`, any other text staying valid. `value`
   *  is what is stored; `label` is already translated by `lib/descriptor-i18n.ts`. No `labelKey`:
   *  the backend's mirror has none, and this module always derives the key from the field path. */
  suggestedValues?: { value: string; label: string }[]
  /** 'select': the choices offered. */
  options?: DocumentFieldOption[]
  /** 'select' only: additional values the backend's validator (field-kinds.ts) still accepts, but
   *  never rendered as a choice here — backward compatibility for a value ALREADY PERSISTED under a
   *  convention `options` no longer offers going forward (today: a VAT rate's bare percentage, before
   *  `vat-rates/registry.ts#vatRateFieldOptions` switched `options`'s own `value` to each rate's
   *  stable catalog id). Read by this file's own `schema.ts` (client-side validation) and
   *  `totals-calculator.ts#resolveVatRatePercent` (resolving a catalog id back to its percentage via
   *  the matching index) — never by a field renderer, which only ever iterates `options`. Absent for
   *  every field that never needed this migration. */
  legacyOptions?: DocumentFieldOption[]
  /** 'select' only: whether a value NOT among `options` is still accepted — but ONLY when `options`
   *  is itself EMPTY (no known catalog for this field at all, e.g. no VAT rate list for the active
   *  company's country — see the backend's vat-rates/). A select with zero options is a dead
   *  control; this is what tells the renderer to fall back to a plain input instead. Never relaxes
   *  anything once a real, non-empty list exists — the backend enforces the exact same rule. */
  allowCustomValue?: boolean
  /** 'money': a fixed ISO 4217 currency code. Ignored when `currencyField` is set. */
  currency?: string
  /** 'money': the key of a top-level sibling field whose current value is the currency to show. */
  currencyField?: string
  /** 'select' — locks this field's value to a SIBLING 'reference' field's
   *  resolved entity (e.g. a credit note's own `currency` following its `invoice`). `field` names
   *  the sibling 'reference' field; `entity` is which EntityReferenceRegistry entry it resolves
   *  against (duplicated rather than cross-read off `field`'s own descriptor, same self-containment
   *  as `sourceField`/`sourceEntity` below); `sourceKey` is the key to copy off that entity's raw
   *  `getFields()` result — see field-renderers/primitive-fields.tsx's 'select' renderer for the
   *  mechanism (pre-fills, disables the control once resolved) and the backend's own
   *  `DocumentFieldDescriptor.lockedFromReference` for the full "why", including the server-side
   *  hard block this screen convenience is backed by, never a substitute for it. */
  /** Read-only while the named top-level value is truthy (set by the backend, e.g. lines read from a
   *  supplier e-invoice). */
  readOnlyWhen?: string
  lockedFromReference?: { field: string; entity: string; sourceKey: string }
  /** 'reference', SINGLE target: which entity the generic search/resolve endpoints target (e.g.
   *  "client"). The stored value is a plain non-empty id string.
   *
   *  ALSO the target hint for 'hiddenReference' — a line-scoped
   *  bookkeeping pointer (e.g. an invoice/quote line's `articleId`) that is never rendered by
   *  anything a human sees: field-renderers/hidden-reference-field.tsx draws nothing for it in the
   *  create/edit form, mirroring the backend's render-html.ts skipping it entirely on the PDF. See
   *  the backend's own `entity` doc comment (descriptors/types.ts) for the full "why a dedicated
   *  kind" account. */
  entity?: string
  /** 'reference', MULTIPLE possible targets (e.g. an invoice's origin can be a quote OR another
   *  invoice) — mutually exclusive with `entity`. When set, the field's stored value is
   *  `{ entity, id }` (see `MultiTargetReferenceValue`), not a bare id: a bare id alone can no
   *  longer say which entity it targets once more than one is possible. */
  entities?: string[]
  /** 'array': the shape of one row. */
  fields?: DocumentFieldDescriptor[]
  min?: number
  max?: number
  /** 'array' only: makes each ROW's text designation search a catalog, see field-renderers/
   *  array-field.tsx and the backend's `DocumentFieldDescriptor.prefillFrom` (descriptors/types.ts)
   *  for the full mechanism. `entity` names the EntityReferenceRegistry entry backing the search
   *  (e.g. "article"); `map` pairs a ROW subfield KEY with a field name on that entity's own raw
   *  record. Opaque to every kind but the array renderer — it never gets interpreted by field kind. */
  prefillFrom?: { entity: string; map: Record<string, string> }
  /** 'rowSelection': the KEY of a 'reference' field elsewhere in THIS document naming the source
   *  document instance — see field-renderers/row-selection-field.tsx and the backend's
   *  row-selection/row-selection.ts for the full design. The stored value is `string[]` (the
   *  selected source rows' stable ids) — a POINTER into the source, never a copy of its values. */
  sourceField?: string
  /** 'rowSelection': which entity `sourceField` must resolve to. */
  sourceEntity?: string
  /** 'rowSelection': the KEY of the 'array' field on the SOURCE type's own descriptor to pick rows from. */
  sourceArrayField?: string
}

/** A multi-target 'reference' field's stored value — see `DocumentFieldDescriptor.entities`. */
export interface MultiTargetReferenceValue {
  entity: string
  id: string
}

/** Whether `field` was declared with `entities` (multi-target) rather than a single `entity`. */
export function isMultiTargetReference(field: DocumentFieldDescriptor): boolean {
  return !!field.entities?.length
}

/** The document's single-target client reference field, the one that drives client-aware behaviour. */
export function findClientReferenceField(
  descriptor: Pick<DocumentTypeDescriptor, "fields">,
): DocumentFieldDescriptor | undefined {
  return descriptor.fields.find(
    (field) => field.kind === "reference" && field.entity === "client" && !field.entities,
  )
}

export interface DocumentActionDescriptor {
  id: string
  label: string
  /** 'always', or the list of record statuses this action is offered for. */
  availableWhen: "always" | string[]
  /** The action's OWN inputs — the exact same field vocabulary as a document's `fields`, rendered
   *  by the exact same DocumentField components, in a small dialog of their own (see
   *  action-params-dialog.tsx) rather than a second form system. Absent/empty: no dialog, the
   *  action just runs. */
  params?: DocumentFieldDescriptor[]
  /**
   * Present only when the active company's COUNTRY forbids this action right now (see the backend's
   * country-policy/country-policy.ts) — PLAIN TEXT, same convention as `label`/a run result's
   * `message`, not an i18n key: this never names a country in code, on either side, it only ever
   * shows what the backend computed. Absent when the action is allowed by the country policy —
   * `isActionAvailable`'s status check is a completely separate concern from this one; an action can
   * fail either, both, or neither.
   */
  policyBlockedReason?: string
  /**
   * The country policy's own per-status narrowing (see the backend's
   * `DocumentActionDescriptorView.policyRestrictedToStatuses`) — a SEPARATE fact from
   * `availableWhen`, deliberately never merged into it: `availableWhen: "always"` means "every
   * existing status, AND a brand-new, never-saved record", and a country restriction only ever
   * narrows the EXISTING-status half (a never-saved record has no status for it to have an opinion
   * about — the same reasoning the backend's own `runAction` per-status 409 check holds). Composed
   * with `availableWhen` by `isActionAvailable` below, the one place both are read together.
   */
  policyRestrictedToStatuses?: string[]
  /**
   * The STATUS EFFECT this action has on the record it acts on — mirrors the backend's own
   * `DocumentActionDescriptor.transitions` (descriptors/lifecycle.ts) exactly, wire shape unchanged.
   * Absent means this action never changes the acted-upon record's own status (its effect, if any,
   * lands on a different record entirely — "convert-to-invoice", or a third-party "duplicate").
   * Used ONLY to render a human-facing "this will move it from X to Y" hint (document-form.tsx) —
   * never to decide whether the action is offered at all, which stays `availableWhen`'s job alone.
   */
  transitions?: DocumentActionTransition[]
  /**
   * Mirrors the backend's `DocumentActionDescriptor.lockedStatuses` (descriptors/types.ts, issue
   * #468) - statuses of an EXISTING record from which the TYPE ITSELF refuses this action, no matter
   * what any country policy says (e.g. "save-draft" on an issued invoice/credit-note, or a
   * signed/accepted quote). A SEPARATE fact from `policyRestrictedToStatuses`: this one can never be
   * widened by country data, so the screen must never offer the action, and must explain why, when
   * this fires - see `document-detail.tsx`'s `document-save-locked-notice`.
   */
  lockedStatuses?: string[]
}

/** One entry of `DocumentActionDescriptor.transitions` — see that field's own comment. */
export interface DocumentActionTransition {
  /** 'always' matches every status, INCLUDING a brand-new, never-saved record. */
  from: string[] | "always"
  /** The resulting status — or, for a transition with more than one honest outcome (the async "send"
   *  shape: the worker's replay either succeeds or, after every retry, fails), every
   *  status it may land on. Mirrors the backend's own `DocumentActionTransition.to` exactly. */
  to: string | string[]
}

/** What running an action hands back — see the backend's ActionResult for the full contract. */
export interface ActionResult {
  document?: DocumentInstance
  changed: boolean
  /** Plain data (not an i18n key), same convention as a descriptor's `label` — shown as-is. */
  message?: string
}

/**
 * The generic list's (document-list.tsx) only per-type hint: which field KEYS form a card's title,
 * and which show as secondary info beneath it. This is what lets the list render CARDS — a title
 * plus a couple of secondary facts, the way clients/articles already do — without inventing a
 * heuristic per document type ("if it's an invoice, show the client"): the descriptor says which
 * field(s) that is, the same way it already says which fields exist at all. See the backend's
 * `DocumentTypeDescriptor.listItem` (descriptors/types.ts) for the full contract this mirrors.
 */
export interface DocumentListItemHint {
  /** Rendered as the card's title, in order, joined by " · ". */
  titleFields?: string[]
  /** Rendered as "<field label>: <value>" secondary lines under the title, in order. */
  secondaryFields?: string[]
}

/** One status a document TYPE's instances can be in — mirrors the backend's
 *  `DocumentStatusDescriptor` (descriptors/types.ts). Plain data, not an i18n key. */
export interface DocumentStatusDescriptor {
  id: string
  label: string
}

export interface DocumentTypeDescriptor {
  id: string
  label: string
  /** Icon key, drawn through `documentTypeIcon` (document-type-icon.tsx). */
  icon?: string
  fields: DocumentFieldDescriptor[]
  actions: DocumentActionDescriptor[]
  listItem?: DocumentListItemHint
  /** The type's lifecycle — see the backend's `DocumentTypeDescriptor.statuses`/`initialStatus`.
   *  Absent for a type that never declared one (the backend's own opt-out). */
  statuses?: DocumentStatusDescriptor[]
  initialStatus?: string
  /** Mirrors the backend's `DocumentTypeDescriptor.numbering` (descriptors/types.ts) — which status
   *  this type's instances receive a NUMBER on first entering. Absent means this type is NEVER
   *  numbered (e.g. "expense") - the one flag every number-displaying UI (the list
   *  card, the detail page's header, the PDF) gates on, so a type that never declares this shows no number
   *  badge at all rather than a permanent "no number yet" placeholder that would never make sense.
   *  `onlyFrom` (issue #471) mirrors the backend field of the same name - see its own doc comment
   *  there for the full "why" (a legacy, pre-feature credit note must never be numbered
   *  retroactively) - and is what `numberingDisplayState` below reads to tell "still a draft, no
   *  number yet" apart from "issued before this feature existed, never to be numbered".
   *  `onEnterStatus` is `string | string[]` (issue #581) - the invoice now numbers at BOTH "sending"
   *  (the ordinary async "send") and "validated" (the new "Validate" action). Every reader goes
   *  through `onEnterStatuses` below rather than comparing to this field directly - see that helper's
   *  own header. */
  numbering?: { onEnterStatus: string | string[]; onlyFrom?: string[] }
}

/** `DocumentTypeDescriptor.numbering.onEnterStatus` normalized to an array - mirrors the backend's own
 *  `onEnterStatuses` (descriptors/types.ts) exactly, for the identical reason: one place that
 *  reconciles the bare-string and set shapes so every caller (`action-presentation.ts`'s own
 *  `actionAssignsNumber`) checks membership the same way. Empty for a type with no `numbering` at all. */
export function onEnterStatuses(numbering: DocumentTypeDescriptor["numbering"]): string[] {
  if (!numbering) return []
  return Array.isArray(numbering.onEnterStatus) ? numbering.onEnterStatus : [numbering.onEnterStatus]
}

/**
 * The three ways a NUMBERED type's instance can show its number - computed once, here, and read by
 * every UI that shows one (document-list.tsx's card, document-detail.tsx's header) so the three
 * never drift into disagreeing about which unnumbered record is a plain draft and which is a legacy
 * one. Callers must already have checked `descriptor.numbering` themselves (this function has
 * nothing to say for an unnumbered type at all - see each `numbering` gate at the call site).
 *
 * PR #473 review point 3: this formula is MIRRORED, not shared, with the backend's own
 * `numbering/display-state.ts#numberingDisplayState` - the PDF (rendering/render-html.ts) computes
 * the SAME "awaiting" vs. "issuedWithoutNumber" answer from that copy, because there is no runtime
 * code-sharing across the backend/frontend TypeScript boundary. The backend's own header explains WHY
 * a mirrored one-liner, not a shared package, was the right call here - and names the exact bug (a
 * document stuck "sending" with no number showing "Draft, no number yet" on its PDF while this
 * function already said "Issued without a number" on screen) this pairing exists to prevent from
 * recurring. Keep the two formulas byte-for-byte identical; a change to one without the other is
 * exactly the drift both files' own tests (`display-state.spec.ts` here, that file's own spec there)
 * are built to catch.
 *
 *  - `'numbered'`: `displayNumber` is set - show it verbatim, the normal case.
 *  - `'awaiting'`: no number yet, but this record's CURRENT status is one it could still receive a
 *    number FROM (`descriptor.initialStatus` itself - a plain draft - or, when `numbering.onlyFrom`
 *    is declared, any status in that list). Shown as `documents.numbering.noneYet` - the same
 *    wording this used to be the ONLY case.
 *  - `'issuedWithoutNumber'`: no number, and the status is neither of the above - the record left its
 *    "could still be numbered" window while genuinely unnumbered, which only happens for a document
 *    issued before its type declared `numbering` at all (issue #471's own credit-note migration
 *    concern: `onlyFrom: ['draft']` refuses to number such a record retroactively - see
 *    `numbering.onlyFrom`'s own header, backend `descriptors/types.ts`, for why a number assigned
 *    after the fact would be a false legal fact, not a fix). Shown as
 *    `documents.numbering.issuedWithoutNumber` - a DISTINCT string from `noneYet`, since the two mean
 *    different things to whoever reads them (one is "not sent yet", the other is "sent, but from
 *    before this record's type was numbered at all").
 */
export type NumberingDisplayState = "numbered" | "awaiting" | "issuedWithoutNumber"

export function numberingDisplayState(
  descriptor: Pick<DocumentTypeDescriptor, "numbering" | "initialStatus">,
  instance: Pick<DocumentInstance, "displayNumber" | "status">,
): NumberingDisplayState {
  if (instance.displayNumber) return "numbered"
  const stillAwaiting =
    instance.status === descriptor.initialStatus ||
    (descriptor.numbering?.onlyFrom?.includes(instance.status) ?? false)
  return stillAwaiting ? "awaiting" : "issuedWithoutNumber"
}

/** `statuses[].label` for `statusId`, falling back to the raw id when the descriptor names no
 *  lifecycle at all or this particular status isn't in it — the same "degrade honestly, never
 *  crash" rule the rest of this generic model already holds for a descriptor/data mismatch. */
export function statusLabel(descriptor: Pick<DocumentTypeDescriptor, "statuses">, statusId: string): string {
  return descriptor.statuses?.find((s) => s.id === statusId)?.label ?? statusId
}

export interface DocumentTypeSummary {
  id: string
  label: string
  icon?: string
}

/** The backend's `DocumentTotals` as the API serializes it - see `DocumentInstance.derivedTotals`. */
export interface DerivedDocumentTotals {
  currency: string | null
  netMinor: number
  vatMinor: number
  grossMinor: number
  vatBreakdown: { ratePercent: number; baseMinor: number; vatMinor: number }[]
  warnings: ServerMessage[]
  showVat?: boolean
}

export interface DocumentInstance {
  id: string
  typeId: string
  status: string
  data: Record<string, unknown>
  createdAt: string
  updatedAt: string
  /** Set the first time this record enters its type's own `numbering.onEnterStatus` — null/absent
   *  before that (a draft has none, and a type with no `numbering` at all never sets it). Never
   *  cleared or reassigned once set — see the backend's `DocumentInstance` schema comment. */
  number?: number | null
  /** `number`, already formatted through the company's own pattern at the moment it was taken — see
   *  the backend's numbering/format-number.ts. Show this verbatim; never reformat `number` yourself. */
  displayNumber?: string | null
  /** Portugal's ATCUD, frozen at issuance (or, for an imported document, at import time, issue
   *  #340). Null for every other country/document. The raw JSON already carries this (the backend
   *  returns the whole row, `findOwnedDocument`), typed here so `document-detail.tsx`'s "not
   *  transmitted" warning can read it without a second, ATCUD-specific fetch. */
  atcud?: string | null
  /** True for a record issued while the unit price was rounded before being multiplied: its totals
   *  keep that rule, on screen too (`line-rounding.ts`). */
  linePriceRoundedFirst?: boolean
  /** Mirrors the backend's `DocumentInstance.lastActionError` — the error from the most recent
   *  FAILED asynchronous action (a "send" that ended in "send_failed"). Null/absent
   *  once cleared by any later write. Shown verbatim, never an i18n key — same convention as
   *  `ActionResult.message`. */
  lastActionError?: string | null
  /** Mirrors the backend's `DocumentInstance.lastArchiveError` — set when this document was
   *  DELIVERED and its legal archiving (⚖) did not succeed, cleared as soon as a later attempt does.
   *  A different fact from `lastActionError` above, and never a stand-in for it: the send worked, it
   *  is the preservation that has a gap. Shown verbatim, like `lastActionError` — the backend rewrites
   *  it from a bare driver message into a full sentence once automatic retries stop explaining it. */
  lastArchiveError?: string | null
  /** Mirrors the backend's `DocumentInstance.conformityRejectedAt`: set while the e-invoicing
   *  platform's latest verdict on this document is a rejection, cleared once it (or a document
   *  correcting it) is accepted. The lifecycle status stays "sent" meanwhile. */
  conformityRejectedAt?: string | null
  /** The platform's own rejection reason, shown verbatim. */
  conformityRejectedReason?: string | null
  /** Issue #373 ("quotes with options") - mirrors the backend's `DocumentInstance.acceptedOption`:
   *  the option name the client chose when accepting a quote offering 2+ of them, written only by the
   *  OTP signature or the manual acceptance, never editable. Null/absent for every quote with fewer
   *  than two options, and for one that has not been accepted yet either way. Shown read-only on the
   *  detail page (document-detail.tsx) - never a form field, this key is not part of any descriptor. */
  acceptedOption?: string | null
  /** Issue #507 - totals the backend derives for this document from ANOTHER document's rows: today
   *  only a LINKED credit note, worth the corrected invoice's selected lines priced with the invoice's
   *  own rules (the backend's `totals/linked-credit-note.ts`, the one rule its settlement, PDF and XML
   *  export read). Absent for every other document. When present, the list row, the header amount and
   *  the totals card show THIS rather than summing the document's own `lines`, which a linked credit
   *  note leaves empty by construction. It is the SAVED state: selecting other lines moves it once the
   *  draft is saved. */
  derivedTotals?: DerivedDocumentTotals | null
  /** Issue #517 - the VAT (and, for Italy, the taxable amount too) converted and frozen into the
   *  seller's own country's national currency, when the invoice's own currency is a different one -
   *  mirrors the backend's `DocumentInstance.vatNationalCurrency*` columns, all six set together or
   *  not at all (`vat-currency-issuance.ts`'s own header). Absent/null for every document whose
   *  seller country has no active requirement (`documents/vat-currency/`), or that already invoices
   *  in the national currency. Never recomputed on the client - this is a frozen, dated legal fact,
   *  not a live calculation the way `DocumentTotals` above is. */
  vatNationalCurrency?: string | null
  vatNationalCurrencyTaxableMinor?: number | null
  vatNationalCurrencyVatMinor?: number | null
  // A STRING over the wire (the backend's Prisma `Decimal` serializes via decimal.js's own
  // `toJSON()`, never a number), see `document-detail.tsx`'s own `Number(...)` coercion, the one
  // place this feature crosses that boundary.
  vatNationalCurrencyRate?: string | number | null
  vatNationalCurrencyRateAsOf?: string | null
  vatNationalCurrencyRateSource?: string | null
}

/**
 * A payment recorded against a document instance — mirrors the backend's `DocumentPaymentResult`
 * (settlement/payments.ts). NOT a document type of its own (see that file's header): no lifecycle, no
 * status, just a record hanging off an existing one.
 *
 * `amountMinor`/`currency` are the amount ACTUALLY received, in the payment's OWN currency —
 * unchanged since always. `documentAmountMinor`/`conversionRate`/`conversionRateAsOf`/
 * `conversionSource` are new: the settlement-relevant figure, already converted
 * into the document's own currency at a DATED rate, pinned at record time. `conversionRate` is null
 * exactly when no conversion was applied (the payment already matched the document's own currency).
 */
export interface DocumentPayment {
  id: string
  documentId: string
  amountMinor: number
  currency: string
  documentAmountMinor: number
  conversionRate: number | null
  conversionRateAsOf: string | null
  conversionSource: string | null
  method: string | null
  paidAt: string
  note: string | null
  createdAt: string
}

/** The balance computed from a document's totals, its recorded payments, and the credit notes
 *  correcting it — mirrors the backend's
 *  `DocumentSettlement` (settlement/compute-settlement.ts). See that file's header on why a credit
 *  note is never merged into `paidMinor`, and why the excess is ONE field (`excessMinor`, renamed
 *  from the earlier `overpaidMinor` — an over-CREDITED document with zero payments was never
 *  "overpaid") surfaced rather than discarded. */
export interface DocumentSettlement {
  totalGrossMinor: number
  paidMinor: number
  creditedMinor: number
  outstandingMinor: number
  excessMinor: number
  settled: boolean
}

/** One credit note counted (or ignored — see `DocumentSettlementResult.warnings`) against a
 *  document's balance — mirrors the backend's `DocumentCreditResult` (settlement/credits.ts). */
export interface DocumentCredit {
  id: string
  displayNumber: string | null
  amountMinor: number
  currency: string
}

/** What `GET /documents/:id/settlement` returns — mirrors the backend's `DocumentSettlementView`.
 *  `totals` is narrowed to only what the settlement UI needs (never the full line-by-line breakdown
 *  DocumentTotals already renders elsewhere via totals-calculator.ts's OWN, client-side copy).
 *  `credits`/`warnings` are new: always present, empty for any type that
 *  isn't an invoice. */
export interface DocumentSettlementResult {
  totals: { currency: string | null; grossMinor: number }
  payments: DocumentPayment[]
  credits: DocumentCredit[]
  warnings: ServerMessage[]
  settlement: DocumentSettlement
}

/** What `GET /documents/:id/tax-warnings` returns — mirrors the backend's `DocumentTaxWarningsView`.
 *  Non-fatal caveats the cross-border tax resolution recorded about THIS document's own amounts (a
 *  buyer VAT number it could not confirm, a destination whose reduced rates it cannot reach). Always
 *  present, empty for a domestic invoice, for a blocked one, and for every type but the invoice — so
 *  the screen reads `.warnings.length` and never has to guard a missing key. Each warning is a
 *  `ServerMessage` the screen renders through `t()` (`lib/server-message.ts`). */
export interface DocumentTaxWarningsResult {
  warnings: ServerMessage[]
}

/** Mirrors the backend's `ActionTransmissionPreview` (actions/action-registry.ts) - issue #581's own
 *  "will confirming this action genuinely transmit the document somewhere, and through what" preview,
 *  read BEFORE the user confirms a lock-confirmation dialog (document-form.tsx's
 *  `DocumentActionLockConfirmHost`). `channelLabel` is plain data, not an i18n key, the same
 *  convention `DocumentActionDescriptor.label` already holds - present only when `transmits` is
 *  true. */
export interface ActionTransmissionPreview {
  transmits: boolean
  channelLabel?: string
}

/** One artifact this archive covers, mirrors the backend's
 *  `StoredArtifactMeta` (documents/archive/persistence.ts). Never the bytes themselves. */
export interface DocumentArchiveArtifact {
  role: string
  mime: string
  byteLength: number
  sha256: string
}

/** One row from `GET /documents/:id/archives` — mirrors the backend's `DocumentArchiveResult`. A
 *  document can have several (one per successful delivery — a re-send after "send_failed" archives
 *  again, see the backend's `DocumentArchive` schema comment), never a "current" singleton.
 *  `retentionUntil`/`retentionBasis` are both null ONLY for a country with no declared retention rule
 *  at all — `retentionBasis` is otherwise ALWAYS set, even alongside a null `retentionUntil`, saying
 *  so plainly (never an invented duration). */
export interface DocumentArchive {
  id: string
  contentHash: string
  uri: string
  artifacts: DocumentArchiveArtifact[]
  archivedAt: string
  retentionUntil: string | null
  retentionBasis: string | null
  /** The same citation as a translatable message; null on rows written before that column existed,
   *  which the screen renders from `retentionBasis` instead. */
  retentionBasisMessage: ServerMessage | null
  /** Mirrors the backend's `retentionCalcVersion` column (see `schema.prisma`'s own comment and the
   *  backend's `archive/retention/calc-version.ts`). NULL for a row written before that column
   *  existed — which includes every row computed by the pre-`cf2e7323` bug that counted every
   *  retention duration from the archiving instant instead of the statute's own origin, up to a year
   *  too EARLY. `document-archive-section.tsx#isRetentionCalcStale` reads this to show a warning
   *  next to `retentionUntil` rather than presenting it as certain. */
  retentionCalcVersion: number | null
}

/**
 * Mirrors the backend's `ManualAcceptanceManifest` (archive/persistence.ts) - issue #421's own
 * probative record of a quote accepted by some means other than the e-signature flow. Read via
 * `GET .../manual-acceptance`; `null` for a quote never manually accepted. Deliberately carries
 * nothing an e-signature record would (no `signedAt`-shaped field, no token/OTP anything) - see
 * the backend's own header on `actions/quote-manual-acceptance.ts` for why that distinction is the
 * entire point of this type existing separately from whatever an e-signature's own view might be.
 */
export interface ManualAcceptance {
  actorId: string
  actorName: string
  actorEmail: string
  note: string
  acceptedAt: string
  /** Issue #364 - the proof file attached at acceptance, archived in the same row. */
  attachment?: { fileName: string; mime: string; byteLength: number; sha256: string }
}

/** What `POST /documents/:id/archives/:archiveId/verify` returns — mirrors the backend's
 *  `ArchiveVerificationResult`. RE-HASHES the bytes stored on disk on every call; never a cached
 *  verdict. */
export type ArchiveVerificationResult =
  | { status: "intact" }
  | { status: "corrupted"; details: { role: string; expected: string; actual: string | null }[] }

/** One row from `GET /documents/:id/authority-events` — mirrors the backend's
 *  `DocumentAuthorityEventResult` (post-deposit conformity tracking). Append-only, most recent
 *  (`observedAt`) first. `statusText`/`reason` are shown
 *  VERBATIM, never translated — the same convention `ActionResult.message`/
 *  `DocumentInstance.lastActionError` already hold: this is what the ISSUING PLATFORM itself said,
 *  not this app's own copy. `statusCode` is either a real platform code (`"fr:202"`, `"pl:200"`, …)
 *  or one of the two SWEEP-OWNED synthetic codes, `"poll:gave-up"`/`"poll:blocked"` — see
 *  `document-conformity-section.tsx`'s own `computeConformityVerdict` for how these map to a badge. */
export interface DocumentAuthorityEvent {
  id: string
  providerId: string
  statusCode: string
  statusText: string | null
  reason: string | null
  observedAt: string
}

/** What `POST /documents/:id/share-link` returns — mirrors the backend's `CreatedShareLink`. The
 *  ONLY place `token`/`path` ever appear: this response is shown once (share-link-dialog.tsx keeps
 *  it in local state only, never persisted), and `GET /documents/:id/share-links` afterwards never
 *  carries either field again — see `ShareLinkSummary` below. */
export interface CreatedShareLink {
  id: string
  token: string
  path: string
  expiresAt: string
}

/** One row from `GET /documents/:id/share-links` — mirrors the backend's `ShareLinkSummary`.
 *  Deliberately carries NO `token`/`tokenHash`: re-displaying a past link's URL is not merely
 *  refused by the screen, the API response makes it impossible. */
export interface ShareLinkSummary {
  id: string
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  active: boolean
}

export interface EntityReferenceOption {
  id: string
  label: string
}

/**
 * Composes the descriptor's OWN `availableWhen` with the country policy's optional per-status
 * narrowing (`policyRestrictedToStatuses`) — the one place both facts are read together, so every
 * caller (document-form.tsx, document-list.tsx) gets the composition "for free" by calling this
 * exactly as before, with no country-awareness of its own.
 *
 * The restriction is skipped entirely for `status === undefined` (a brand-new, never-saved record):
 * see `policyRestrictedToStatuses`'s own comment for why — a country's per-status rule narrows which
 * EXISTING statuses the action may run from, never whether a fresh record may reach its first save.
 */
export function isActionAvailable(action: DocumentActionDescriptor, status: string | undefined): boolean {
  const availableByDescriptor =
    action.availableWhen === "always" || (status !== undefined && action.availableWhen.includes(status))
  if (!availableByDescriptor) return false

  // `lockedStatuses` (issue #468) - mirrors the backend's own `isActionAvailable` (descriptors/
  // types.ts): a code-level lock, never a country-policy one, and never applicable to a brand-new,
  // never-saved record (`status === undefined`). Checked BEFORE the country policy below, which
  // returns early: a country file that allows more statuses than the type does must never reopen
  // on screen what the backend refuses.
  if (status !== undefined && action.lockedStatuses?.includes(status)) {
    return false
  }
  if (status !== undefined && action.policyRestrictedToStatuses) {
    return action.policyRestrictedToStatuses.includes(status)
  }
  return true
}

/**
 * Mirrors the backend's own `resolveTransitionTarget` (descriptors/lifecycle.ts) exactly: the status
 * (or, for a transition with more than one honest outcome, every status — see
 * `DocumentActionTransition.to`'s own comment) this action's declared `transitions` say a record
 * currently at `fromStatus` (undefined = not saved yet) will move to. Undefined when the action
 * declares no `transitions` at all (its effect, if any, lands on a DIFFERENT record —
 * "convert-to-invoice", "duplicate") or none of them matches.
 *
 * Display-only on this side: the backend is what actually ENFORCES the transition (runAction) — this
 * is only ever read to render the "this will move it from X to Y" hint (document-form.tsx), never to
 * decide whether an action may run, which stays `isActionAvailable`'s job alone.
 */
export function resolveTransitionTarget(
  action: DocumentActionDescriptor,
  fromStatus: string | undefined,
): string | string[] | undefined {
  if (!action.transitions) return undefined
  for (const transition of action.transitions) {
    if (transition.from === "always") return transition.to
    if (fromStatus !== undefined && transition.from.includes(fromStatus)) return transition.to
  }
  return undefined
}

/**
 * A RECURRENCE — mirrors the backend's `DocumentScheduleRecord`
 * (schedules/schedule.persistence.ts). "Replay `actionId` on `sourceDocumentId`, on this cadence" —
 * generic, the same way `DocumentInstance` names no document type: the invoice case (cadence ===
 * "monthly", actionId === "duplicate") is the FIRST consumer, never something this shape hard-codes.
 */
export interface DocumentSchedule {
  id: string
  typeId: string
  sourceDocumentId: string
  actionId: string
  /** One of "weekly" | "monthly" | "quarterly" | "yearly" — plain string, same convention as
   *  `DocumentInstance.status`: closed at the backend's own cadence.ts, not typed as a union here. */
  cadence: string
  anchorDay: number | null
  nextRunAt: string
  lastRunAt: string | null
  /** The most recent occurrence's failure, if any — VISIBLE, never a silent gap (see the backend's
   *  `DocumentSchedule.lastError` schema comment). Cleared by the next SUCCESSFUL occurrence. */
  lastError: string | null
  enabled: boolean
  /** Today, only `{ thenSend?: boolean }` — see the backend's duplicate-extension.ts. */
  params: Record<string, unknown> | null
  createdAt: string
}

/** One of the eleven canonical correction routes, as `GET .../correction-routes` hands it back for
 *  ONE document's own seller country — mirrors the backend's `CorrectionRouteView`
 *  (correction-routes/correction-routes.ts). `status` is the closed
 *  `required`/`allowed`/`forbidden`/`unverified` vocabulary that file's own schema.ts enforces.
 *  `label` is the legal citation (or, for `unverified`, the honest resolution note) VERBATIM off the
 *  country file's own provenance — rendered as-is by the screen, NEVER re-summarized: the same
 *  "backend's own words, not this app's paraphrase" convention `DocumentAuthorityEvent.statusText`/
 *  `ActionResult.message` already hold. `implemented` is which of the eleven this repo actually WIRES
 *  to a real mechanism today — only `INTERNAL_CREDIT_NOTE`, see that file's own header. */
export interface CorrectionRouteView {
  routeId: string
  status: "required" | "allowed" | "forbidden" | "unverified"
  label: string
  implemented: boolean
}

/** What `GET /documents/:id/correction-routes` returns — mirrors the backend's
 *  `CorrectionRoutesDecision`. `limitation` is always present, plain text (never an i18n key): the
 *  seller-only scope this read never pretends to answer for the buyer's side — see the
 *  backend's own `LIMITATION_TEXT` for the exact wording this always carries verbatim. */
export interface CorrectionRoutesDecision {
  countryCode: string
  routes: CorrectionRouteView[]
  limitation: string
}
