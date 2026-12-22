import type { TFunction } from "i18next"

import type { DocumentActionDescriptor, DocumentTypeDescriptor } from "@/components/documents/types"
import {
  isActionAvailable,
  onEnterStatuses,
  resolveTransitionTarget,
  statusLabel,
} from "@/components/documents/types"

/** The possible resulting status(es) of `action` from `fromStatus`, always as an array — the single-
 *  status and multi-status shapes of `resolveTransitionTarget`'s own return value collapsed into one
 *  form for the two predicates below, which only ever need to check membership. */
function transitionTargets(action: DocumentActionDescriptor, fromStatus: string | undefined): string[] {
  const target = resolveTransitionTarget(action, fromStatus)
  if (!target) return []
  return Array.isArray(target) ? target : [target]
}

/**
 * Pure, render-free rules for HOW a document's declared actions are presented — which one is the
 * single primary button, which one is "the save", what the transition caption under a button says.
 * Shared by the create dialog (document-create-dialog.tsx) and the detail page (document-detail.tsx)
 * so the two surfaces never disagree on what "the main thing to do next" is for the same record.
 *
 * Nothing here names a document TYPE. Action IDS are named, deliberately, in `NEVER_PRIMARY`:
 * the same convention document-list.tsx / document-form.tsx already hold for "cancel",
 * "download-xml" and "share-link" (an action id is a cross-type vocabulary the descriptors share;
 * a type id is not). A plugin's own action never hits that set and is presented like any other.
 */

/** Actions that must never become the one highlighted button, whatever their position in the
 *  descriptor: an irreversible removal ("delete") or voiding ("cancel") is offered, but as a
 *  deliberate choice inside the menu, never as the thing a stray Enter or a fast click lands on. */
const NEVER_PRIMARY = new Set(["delete", "cancel", "cancel-receipt"])

/**
 * "The save" for a record at `currentStatus`: the action whose declared transition lands the record
 * on the very status it is already in (draft → draft, received → received). Deduced from the
 * descriptor's own `transitions`, never from an id — a type whose "save" is called "receive" (the
 * received invoice) qualifies exactly like one whose save is called "save-draft".
 * Undefined for a record that has no status yet (nothing can "keep" a status that doesn't exist)
 * and for a status no available action re-targets.
 */
export function findSaveAction(
  actions: DocumentActionDescriptor[],
  currentStatus: string | undefined,
): DocumentActionDescriptor | undefined {
  if (currentStatus === undefined) return undefined
  return actions.find((action) => {
    const target = resolveTransitionTarget(action, currentStatus)
    if (target === undefined) return false
    return Array.isArray(target)
      ? target.length === 1 && target[0] === currentStatus
      : target === currentStatus
  })
}

/**
 * Whether running `action` from `currentStatus` is about to LOCK the record — turn its own "save"
 * (`findSaveAction` above, whatever it is called for this type) from available to unavailable. This
 * reads ONLY the country policy's already-composed facts (`policyRestrictedToStatuses`, via
 * `isActionAvailable` — see that function's own header): no action id, type id or country is ever
 * named here, so a country whose policy does NOT narrow re-editing never shows a warning (nothing is
 * about to lock), and a type whose "save" is restricted by a FUTURE country file gets the warning for
 * free, with no change needed on this side. The backend's policy data stays the one source of truth
 * for WHETHER a record locks; this only asks it.
 *
 * `false` when the record is ALREADY locked in `currentStatus` (a retry from a failed send, say) —
 * nothing NEW is being locked by this particular click, so warning again would only be noise, not a
 * fact. `false` too, obviously, for an action with no transition at all (its effect lands on a
 * different record, or nowhere) or one that keeps the save action available in every status it can
 * lead to.
 */
export function actionLocksDocument(
  actions: DocumentActionDescriptor[],
  action: DocumentActionDescriptor,
  currentStatus: string | undefined,
): boolean {
  const saveAction = findSaveAction(actions, currentStatus)
  if (!saveAction || !isActionAvailable(saveAction, currentStatus)) return false
  const targets = transitionTargets(action, currentStatus)
  return targets.length > 0 && targets.every((status) => !isActionAvailable(saveAction, status))
}

/** Whether running `action` from `currentStatus` will assign this record its type's own number —
 *  reads the descriptor's own `numbering.onEnterStatus` (see `DocumentTypeDescriptor.numbering`'s own
 *  header) rather than naming a type or an action: a type with no `numbering` at all is never
 *  numbered, whatever action runs. Used only to word the lock-confirmation dialog accurately — never
 *  to decide whether the record actually gets numbered, which stays entirely the backend's job. */
export function actionAssignsNumber(
  descriptor: DocumentTypeDescriptor,
  action: DocumentActionDescriptor,
  currentStatus: string | undefined,
): boolean {
  if (!descriptor.numbering) return false
  const onEnterStatusSet = onEnterStatuses(descriptor.numbering)
  return transitionTargets(action, currentStatus).some((status) => onEnterStatusSet.includes(status))
}

/**
 * The ONE primary action for a screen — the rule the detail page's header applies:
 *  - a form with unsaved edits wants to be saved before anything else, so the save action (above)
 *    wins whenever there is one;
 *  - otherwise the first action the descriptor lists that is runnable right now (not blocked by
 *    the country policy), is not the save itself, and is not in `NEVER_PRIMARY` — descriptor order
 *    is the type's own statement of what matters most ("send" before "record-payment"…);
 *  - failing that, the save action again, even when the policy blocks it: a visibly disabled
 *    primary carrying its reason reads as a rule, an empty header slot reads as a bug.
 * Everything else goes to the secondary menu — `secondaryActions` below.
 */
export function pickPrimaryAction(
  actions: DocumentActionDescriptor[],
  currentStatus: string | undefined,
  isDirty: boolean,
): DocumentActionDescriptor | undefined {
  const save = findSaveAction(actions, currentStatus)
  if (isDirty && save) return save
  const nextStep = actions.find(
    (action) => action !== save && !action.policyBlockedReason && !NEVER_PRIMARY.has(action.id),
  )
  return nextStep ?? save ?? actions.find((action) => !NEVER_PRIMARY.has(action.id))
}

export function secondaryActions(
  actions: DocumentActionDescriptor[],
  primary: DocumentActionDescriptor | undefined,
): DocumentActionDescriptor[] {
  return actions.filter((action) => action !== primary)
}

/** The action that adds a payment to the record's balance. */
export const RECORD_PAYMENT_ACTION_ID = "record-payment"

export interface ActionPresentation {
  primary: DocumentActionDescriptor | undefined
  secondary: DocumentActionDescriptor[]
  /** The primary slot shows the settled mark instead of a button. */
  settled: boolean
}

/**
 * `pickPrimaryAction` and `secondaryActions` once the record's balance is known. A settled balance
 * leaves nothing to record, so "record-payment" is dropped; when it was the primary, the slot shows
 * the settled mark rather than promoting the next action into it.
 */
export function presentActions(
  actions: DocumentActionDescriptor[],
  currentStatus: string | undefined,
  isDirty: boolean,
  balanceSettled: boolean,
): ActionPresentation {
  const primary = pickPrimaryAction(actions, currentStatus, isDirty)
  if (!balanceSettled) return { primary, secondary: secondaryActions(actions, primary), settled: false }

  const remaining = actions.filter((action) => action.id !== RECORD_PAYMENT_ACTION_ID)
  if (primary?.id === RECORD_PAYMENT_ACTION_ID)
    return { primary: undefined, secondary: remaining, settled: true }
  return { primary, secondary: secondaryActions(remaining, primary), settled: false }
}

/**
 * Actions declared on a descriptor that never get a GENERIC button: not in a create dialog, not in
 * the detail page's cluster (`use-document-form.ts`'s `availableActions`), not in a list row
 * (`document-list.tsx`). One list, so the three surfaces cannot drift apart:
 *  - "cancel": declared purely for the backend's own country-policy/status gates (cancel-policy.ts,
 *    invoice.descriptor.ts), but its ONE entry point is the correction-routes dialog
 *    (custom/invoice-correction-routes-button.tsx, with its own irreversibility confirmation). An
 *    irreversible action gets ONE clearly-labelled door, not two.
 *  - "download-xml" and "share-link": declared for the status/policy gates only, and neither is a
 *    POST through `runAction` (a plain GET, a REST resource) - the detail page offers them through
 *    their own dedicated entries instead (document-detail.tsx).
 *  - "accept-manually" (issue #421), for a DIFFERENT reason: it IS a POST through `runAction`, but
 *    the generic `ActionParamsDialog` cannot enforce a required, non-empty note or carry this
 *    action's own "this is not an electronic signature" warning (see `mark-quote-accepted-dialog.tsx`'s
 *    own header) - the detail page offers it through that dedicated dialog instead. Marking a quote
 *    accepted is a detail-page action, not a one-click row action.
 */
const DEDICATED_ENTRY_ACTION_IDS = new Set(["cancel", "download-xml", "share-link", "accept-manually"])

/** Whether `action` may appear as a generic button (create dialog, detail page, list row): false for
 *  every action listed in `DEDICATED_ENTRY_ACTION_IDS` above, which has its own dedicated entry. */
export function isRowOrDetailAction(action: Pick<DocumentActionDescriptor, "id">): boolean {
  return !DEDICATED_ENTRY_ACTION_IDS.has(action.id)
}

/** The actions a brand-new record of this type could run from its create dialog: the same set
 *  `use-document-form.ts` offers there (`availableActions`, read with no status yet). */
function createTimeActions(descriptor: Pick<DocumentTypeDescriptor, "actions">): DocumentActionDescriptor[] {
  return descriptor.actions.filter(
    (action) => isRowOrDetailAction(action) && isActionAvailable(action, undefined),
  )
}

/** Whether a saved record offers `action` at all, before its own status gate: a record that holds a
 *  number is never offered "delete", whatever its status; the server refuses it too. */
export function isOfferedOnRecord(
  action: DocumentActionDescriptor,
  displayNumber: string | null | undefined,
) {
  return !(action.id === "delete" && displayNumber)
}

/**
 * Whether the list page's "New <type>" button can actually do anything right now: the SAME rule the
 * create dialog uses to pick its final button (`document-create-dialog.tsx`'s `primaryAction`, the
 * first create-time action with no `policyBlockedReason`). When none exists, opening the dialog
 * would only walk someone through every field before refusing to save at the last step (PR #473
 * review, round 2: a Polish credit note stays LISTED, so issued ones remain reachable, while its
 * "save-draft"/"send" are both policy-blocked - see countries/data/pl.json (section "policy")'s own notes).
 *
 * Generic on purpose, like every predicate in this file: it reads the descriptor's own actions and
 * their `policyBlockedReason`, never a type id or country code.
 */
export function canCreateDocument(descriptor: Pick<DocumentTypeDescriptor, "actions">): boolean {
  return createTimeActions(descriptor).some((action) => !action.policyBlockedReason)
}

/** The policy reasons that make `canCreateDocument` false, deduplicated and joined the way the
 *  create dialog's own disabled final button joins them (`blockedReasons.join(" · ")`). */
export function createBlockedReasons(
  descriptor: Pick<DocumentTypeDescriptor, "actions">,
): string | undefined {
  const reasons = Array.from(
    new Set(
      createTimeActions(descriptor)
        .map((action) => action.policyBlockedReason)
        .filter((reason): reason is string => !!reason),
    ),
  )
  return reasons.length > 0 ? reasons.join(" · ") : undefined
}

/**
 * The entries a saved record offers BESIDES its `runAction` POSTs — each declared on the descriptor
 * for the status/country-policy gates only, and each reached through its own mechanism rather than
 * the generic action runner (document-list.tsx's row cluster spells out why for each):
 *  - "download-xml": a plain GET per syntax (`documents.service.ts#downloadDocumentFormat`);
 *  - "share-link": REST resources of their own (share-links/), behind share-link-dialog.tsx;
 *  - "duplicate": ALSO the gate for offering a RECURRENCE (create-recurrence-dialog.tsx) — a
 *    plugin's own type gets it for free the moment it registers "duplicate" too; "then send" inside
 *    that dialog is offered only to a type that ALSO declares "send", never assumed.
 * Read in one place so the list row and the detail page's menu can never disagree.
 */
export function extraActionGates(descriptor: DocumentTypeDescriptor, status: string) {
  const downloadXml = descriptor.actions.find((action) => action.id === "download-xml")
  const shareLink = descriptor.actions.find((action) => action.id === "share-link")
  const duplicate = descriptor.actions.find((action) => action.id === "duplicate")
  return {
    downloadXml: downloadXml && isActionAvailable(downloadXml, status) ? downloadXml : undefined,
    shareLink: shareLink && isActionAvailable(shareLink, status) ? shareLink : undefined,
    recurrence: !!duplicate && isActionAvailable(duplicate, status),
    offerThenSend: descriptor.actions.some((action) => action.id === "send"),
  }
}

/**
 * Per-type wording for `saveDraftLockNotice` below - one literal `t(...)` call per type so
 * `i18n:check`'s static scan (a regex over the source tree, not a control-flow analysis) finds every
 * key as USED regardless of which branch actually runs for a given document, and never flags one as
 * dead. Keyed by `DocumentTypeDescriptor.id`, never guessed from the action id - a plugin's own type
 * that reuses "save-draft" without ever declaring `lockedStatuses` (so `saveDraftLockNotice` never
 * fires for it) needs no entry here at all; one that DOES lock falls back to the generic wording.
 */
const SAVE_LOCKED_MESSAGE_BY_TYPE: Record<string, (t: TFunction) => string> = {
  invoice: (t) => t("documents.form.saveLocked.invoice"),
  "credit-note": (t) => t("documents.form.saveLocked.creditNote"),
  quote: (t) => t("documents.form.saveLocked.quote"),
}

/**
 * The notice document-detail.tsx shows (`document-save-locked-notice`) when this record's "save"
 * action (id "save-draft" - the one virtually every document type shares) is DECLARED but currently
 * REFUSED for an EXISTING record - whether that refusal comes from the type's own `lockedStatuses`
 * (issue #468 - an issued invoice/credit-note, a signed/accepted quote) or from a country policy's
 * `policyRestrictedToStatuses` (the pre-existing invoice rule every shipped `country-policy/data/*.json` declares).
 * Both reasons get the SAME notice: from the screen's point of view the record is locked either way,
 * and there is nothing actionable in telling the two apart (the backend's own 409 message is what
 * distinguishes them for a scripted client - see `documents.service.ts#runAction`).
 *
 * `undefined` for a brand-new, never-saved record (`currentStatus === undefined` - nothing is locked
 * yet, there is no status for either gate to have an opinion about), for a type that declares no
 * "save-draft" action at all, and once that action IS available again (a still-editable draft, or a
 * "sent" quote - see quote.descriptor.ts's own `lockedStatuses` comment for why "sent" stays open).
 */
export function saveDraftLockNotice(
  t: TFunction,
  descriptor: DocumentTypeDescriptor,
  currentStatus: string | undefined,
): string | undefined {
  if (currentStatus === undefined) return undefined
  const saveDraft = descriptor.actions.find((action) => action.id === "save-draft")
  if (!saveDraft || isActionAvailable(saveDraft, currentStatus)) return undefined
  const message = SAVE_LOCKED_MESSAGE_BY_TYPE[descriptor.id]
  return message ? message(t) : t("documents.form.saveLocked.generic")
}

/**
 * The human-facing "this will move it from X to Y" caption for one action — or undefined when the
 * action declares no transition for the current status (its effect lands on a different record, or
 * nowhere). Mirrors what document-form.tsx's action row used to compute inline; extracted so the
 * detail page's menu items and the create dialog's footer buttons say the same thing.
 */
export function transitionHint(
  t: TFunction,
  descriptor: DocumentTypeDescriptor,
  action: DocumentActionDescriptor,
  currentStatus: string | undefined,
): string | undefined {
  const target = resolveTransitionTarget(action, currentStatus)
  if (!target) return undefined
  return t("documents.form.transitionHint", {
    from:
      currentStatus !== undefined
        ? statusLabel(descriptor, currentStatus)
        : t("documents.form.transitionFromNew"),
    // `target` is an ARRAY for a transition with more than one honest outcome (the async "send"
    // shape: the worker's replay either succeeds or, after every retry, fails) — joined with a
    // translated "or" rather than picking one arbitrarily, so the hint stays truthful about both.
    to: (Array.isArray(target) ? target : [target])
      .map((status) => statusLabel(descriptor, status))
      .join(` ${t("documents.form.transitionOr")} `),
  })
}
