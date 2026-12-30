import type { TFunction } from "i18next"
import { describe, expect, it } from "vitest"

import {
  actionAssignsNumber,
  actionLocksDocument,
  canCreateDocument,
  extraActionGates,
  pickPrimaryAction,
  presentActions,
  saveDraftLockNotice,
} from "./action-presentation"
import { isOfferedOnRecord } from "./offered-on-record"
import type { DocumentActionDescriptor, DocumentTypeDescriptor } from "./types"

/**
 * Mirrors the REAL shape this codebase's invoice descriptor + FR/DE/IT/PL/PT country-policy files
 * produce (see backend's invoice.descriptor.ts and country-policy/data/*.json): "save-draft" is
 * declared `availableWhen: "always"` at the descriptor level (SAVE_DRAFT_TRANSITIONS' own `from:
 * 'always'`) and only the country policy's `policyRestrictedToStatuses: ["draft"]` narrows it once
 * the record leaves "draft" — exactly the fact `actionLocksDocument` reads, never a hardcoded action
 * id. `send` moves draft/send_failed -> sending, sending -> sent/send_failed, matching
 * SEND_TRANSITIONS.
 */
const saveDraft: DocumentActionDescriptor = {
  id: "save-draft",
  label: "Save draft",
  availableWhen: "always",
  transitions: [{ from: "always", to: "draft" }],
  policyRestrictedToStatuses: ["draft"],
}
const send: DocumentActionDescriptor = {
  id: "send",
  label: "Send",
  availableWhen: ["draft", "send_failed"],
  transitions: [
    { from: ["draft", "send_failed"], to: "sending" },
    { from: ["sending"], to: ["sent", "send_failed"] },
  ],
}
const cancel: DocumentActionDescriptor = {
  id: "cancel",
  label: "Cancel",
  availableWhen: ["sent", "send_failed"],
  transitions: [{ from: ["sent", "send_failed"], to: "cancelled" }],
}
/**
 * Issue #581 - "Validate": numbers and locks a draft invoice without sending it, mirroring the real
 * backend shape (invoice.descriptor.ts's `VALIDATE_TRANSITIONS`): lands on "validated" for the
 * ordinary case, or "sending" for the one case where validating actually performs a real send (a
 * country channel mandate active for this exact operation - today France's PDP, Italy's SdI).
 */
const validate: DocumentActionDescriptor = {
  id: "validate",
  label: "Validate",
  availableWhen: ["draft"],
  transitions: [{ from: ["draft"], to: ["validated", "sending"] }],
}
const lockedActions = [saveDraft, send, cancel]

function descriptor(actions: DocumentActionDescriptor[], numbering?: { onEnterStatus: string | string[] }) {
  return { id: "invoice", label: "Invoice", fields: [], actions, numbering } as DocumentTypeDescriptor
}

describe("actionLocksDocument", () => {
  it("is true for 'send' from 'draft', when the country policy restricts 'save-draft' to 'draft' — the real FR/DE/IT/PL/PT shape", () => {
    expect(actionLocksDocument(lockedActions, send, "draft")).toBe(true)
  })

  it("is false for a country whose policy does NOT restrict re-editing — no `policyRestrictedToStatuses` on the save action at all", () => {
    const unrestrictedSave: DocumentActionDescriptor = { ...saveDraft, policyRestrictedToStatuses: undefined }
    expect(actionLocksDocument([unrestrictedSave, send, cancel], send, "draft")).toBe(false)
  })

  it("is false on a RETRY from 'send_failed' — the record is already locked, so nothing NEW locks here", () => {
    expect(actionLocksDocument(lockedActions, send, "send_failed")).toBe(false)
  })

  it("is false for an action that declares no transition at all (its effect lands elsewhere)", () => {
    const duplicate: DocumentActionDescriptor = {
      id: "duplicate",
      label: "Duplicate",
      availableWhen: "always",
    }
    expect(actionLocksDocument(lockedActions, duplicate, "draft")).toBe(false)
  })

  it("is false for the save action running on itself (saving a draft never locks the draft)", () => {
    expect(actionLocksDocument(lockedActions, saveDraft, "draft")).toBe(false)
  })

  it("is false when there is no save action for this type/status to compare against", () => {
    expect(actionLocksDocument([send, cancel], send, "draft")).toBe(false)
  })

  it("issue #581: is true for 'validate' from 'draft' - the same lock 'send' causes, since 'validate' also retargets 'save-draft's own country-restricted statuses", () => {
    expect(actionLocksDocument([saveDraft, validate, send, cancel], validate, "draft")).toBe(true)
  })
})

describe("actionAssignsNumber", () => {
  it("is true when the action's transition lands on the type's own numbering.onEnterStatus", () => {
    expect(actionAssignsNumber(descriptor(lockedActions, { onEnterStatus: "sending" }), send, "draft")).toBe(
      true,
    )
  })

  it("is false for a type with no `numbering` declared at all", () => {
    expect(actionAssignsNumber(descriptor(lockedActions), send, "draft")).toBe(false)
  })

  it("is false when the transition target isn't the numbering status", () => {
    expect(
      actionAssignsNumber(descriptor(lockedActions, { onEnterStatus: "sent" }), saveDraft, "draft"),
    ).toBe(false)
  })

  // Issue #581: `numbering.onEnterStatus` widened from a bare string to a SET - the invoice's own real
  // shape is now `["sending", "validated"]` (both "send" and the new "validate" can be the first
  // transition that numbers a record). These three prove the SET form is read correctly, not just the
  // single-string form every test above already covers.
  it("is true for 'validate' landing on 'validated', against a SET onEnterStatus", () => {
    const invoiceDescriptor = descriptor([saveDraft, validate, send, cancel], {
      onEnterStatus: ["sending", "validated"],
    })
    expect(actionAssignsNumber(invoiceDescriptor, validate, "draft")).toBe(true)
  })

  it("is true for 'validate' landing on 'sending' (the mandated-channel branch), against the SAME SET", () => {
    const mandatedValidate: DocumentActionDescriptor = {
      ...validate,
      transitions: [{ from: ["draft"], to: "sending" }],
    }
    const invoiceDescriptor = descriptor([saveDraft, mandatedValidate, send, cancel], {
      onEnterStatus: ["sending", "validated"],
    })
    expect(actionAssignsNumber(invoiceDescriptor, mandatedValidate, "draft")).toBe(true)
  })

  it("is still true for 'send' against the SET form (backward compatible with the single-status case)", () => {
    const invoiceDescriptor = descriptor([saveDraft, validate, send, cancel], {
      onEnterStatus: ["sending", "validated"],
    })
    expect(actionAssignsNumber(invoiceDescriptor, send, "draft")).toBe(true)
  })
})

/** Echoes the key back - enough to prove WHICH key `saveDraftLockNotice` picked without needing the
 *  real i18next catalog loaded in this unit spec. */
const echoT = ((key: string) => key) as TFunction

describe("saveDraftLockNotice", () => {
  // Issue #468 shape: the descriptor's own `lockedStatuses` refuses "save-draft" once the record has
  // left "draft" - no `policyRestrictedToStatuses` involved at all.
  const codeLockedSave: DocumentActionDescriptor = {
    id: "save-draft",
    label: "Save draft",
    availableWhen: "always",
    transitions: [{ from: "always", to: "draft" }],
    lockedStatuses: ["sending", "sent", "send_failed", "cancelled"],
  }

  it('returns the invoice-specific key once "save-draft" is locked for the current status', () => {
    const invoiceDescriptor = descriptor([codeLockedSave, send, cancel])
    expect(saveDraftLockNotice(echoT, invoiceDescriptor, "sent")).toBe("documents.form.saveLocked.invoice")
  })

  it('returns the credit-note-specific key for a descriptor id of "credit-note"', () => {
    const creditNoteDescriptor = {
      ...descriptor([codeLockedSave, send]),
      id: "credit-note",
    } as DocumentTypeDescriptor
    expect(saveDraftLockNotice(echoT, creditNoteDescriptor, "sent")).toBe(
      "documents.form.saveLocked.creditNote",
    )
  })

  it('returns the quote-specific key for a descriptor id of "quote"', () => {
    const quoteDescriptor = { ...descriptor([codeLockedSave, send]), id: "quote" } as DocumentTypeDescriptor
    expect(saveDraftLockNotice(echoT, quoteDescriptor, "sent")).toBe("documents.form.saveLocked.quote")
  })

  it("falls back to the generic key for a type with no dedicated wording", () => {
    const pluginDescriptor = {
      ...descriptor([codeLockedSave, send]),
      id: "some-plugin-type",
    } as DocumentTypeDescriptor
    expect(saveDraftLockNotice(echoT, pluginDescriptor, "sent")).toBe("documents.form.saveLocked.generic")
  })

  it("returns undefined once 'save-draft' is available again (e.g. a quote's own 'sent' status)", () => {
    const quoteDescriptor = { ...descriptor([saveDraft, send]), id: "quote" } as DocumentTypeDescriptor
    // `saveDraft` above only ever carries `policyRestrictedToStatuses: ["draft"]` - swap it out for
    // an action truly unrestricted, so this proves the "available" branch, not a policy coincidence.
    const openSave: DocumentActionDescriptor = { ...saveDraft, policyRestrictedToStatuses: undefined }
    expect(
      saveDraftLockNotice(echoT, { ...quoteDescriptor, actions: [openSave, send] }, "sent"),
    ).toBeUndefined()
  })

  it("returns undefined for a brand-new, never-saved record (status undefined)", () => {
    const invoiceDescriptor = descriptor([codeLockedSave, send])
    expect(saveDraftLockNotice(echoT, invoiceDescriptor, undefined)).toBeUndefined()
  })

  it('returns undefined for a type that declares no "save-draft" action at all', () => {
    const noSaveDraft = descriptor([send, cancel])
    expect(saveDraftLockNotice(echoT, noSaveDraft, "sent")).toBeUndefined()
  })

  it("also fires for the pre-existing country-policy lock (policyRestrictedToStatuses), same wording", () => {
    // `saveDraft` (this file's own top-level fixture) carries `policyRestrictedToStatuses: ["draft"]`
    // and NO `lockedStatuses` at all - the France invoice shape this notice already had to cover.
    const invoiceDescriptor = descriptor([saveDraft, send, cancel])
    expect(saveDraftLockNotice(echoT, invoiceDescriptor, "sending")).toBe("documents.form.saveLocked.invoice")
  })
})

describe("canCreateDocument", () => {
  it("is false when only a draft's delete is left unblocked: deleting never creates anything", () => {
    const blocked = "Forbidden for this country"
    const type = {
      initialStatus: "draft",
      actions: [
        { id: "save-draft", label: "Save draft", availableWhen: "always", policyBlockedReason: blocked },
        { id: "send", label: "Send", availableWhen: ["draft"], policyBlockedReason: blocked },
        { id: "delete", label: "Delete", availableWhen: ["draft"] },
      ],
    } as Pick<DocumentTypeDescriptor, "actions" | "initialStatus">
    expect(canCreateDocument(type)).toBe(false)
  })
})

describe("canCreateDocument, evaluated like the create dialog (a record with no status yet)", () => {
  it("is false when save-draft is blocked even though a draft-only send is not", () => {
    const type = {
      initialStatus: "draft",
      actions: [
        { id: "save-draft", label: "Save draft", availableWhen: "always", policyBlockedReason: "Forbidden" },
        { id: "send", label: "Send", availableWhen: ["draft", "send_failed"] },
        { id: "validate", label: "Validate", availableWhen: ["draft"] },
      ],
    } as Pick<DocumentTypeDescriptor, "actions" | "initialStatus">
    expect(canCreateDocument(type)).toBe(false)
  })

  it("is true when save-draft itself is allowed", () => {
    const type = {
      initialStatus: "draft",
      actions: [{ id: "save-draft", label: "Save draft", availableWhen: "always" }],
    } as Pick<DocumentTypeDescriptor, "actions" | "initialStatus">
    expect(canCreateDocument(type)).toBe(true)
  })
})

describe("presentActions", () => {
  const recordPayment: DocumentActionDescriptor = {
    id: "record-payment",
    label: "Record payment",
    availableWhen: ["sent"],
  }
  const exportAccounting: DocumentActionDescriptor = {
    id: "export-accounting",
    label: "Export to accounting",
    availableWhen: ["sent"],
  }
  const ids = (actions: DocumentActionDescriptor[]) => actions.map((action) => action.id)

  it("an unsettled balance keeps record-payment as the primary", () => {
    const presented = presentActions([recordPayment, exportAccounting, cancel], "sent", false, false)
    expect(presented.primary?.id).toBe("record-payment")
    expect(ids(presented.secondary)).toEqual(["export-accounting", "cancel"])
    expect(presented.settled).toBe(false)
  })

  it("a settled balance replaces a record-payment primary with the settled mark, never promoting the next action", () => {
    const presented = presentActions([recordPayment, exportAccounting, cancel], "sent", false, true)
    expect(presented.primary).toBeUndefined()
    expect(presented.settled).toBe(true)
    expect(ids(presented.secondary)).toEqual(["export-accounting", "cancel"])
  })

  it("a settled balance drops record-payment from the menu when another action is the primary", () => {
    const presented = presentActions([exportAccounting, recordPayment, cancel], "sent", false, true)
    expect(presented.primary?.id).toBe("export-accounting")
    expect(presented.settled).toBe(false)
    expect(ids(presented.secondary)).toEqual(["cancel"])
  })

  it("a settled balance with no record-payment offered changes nothing", () => {
    const presented = presentActions([exportAccounting, cancel], "sent", false, true)
    expect(presented.primary?.id).toBe("export-accounting")
    expect(presented.settled).toBe(false)
    expect(ids(presented.secondary)).toEqual(["cancel"])
  })
})

describe("pickPrimaryAction - cancelling a recorded goods receipt", () => {
  it("never highlights cancel-receipt, even when it is the only action left", () => {
    const cancel: DocumentActionDescriptor = {
      id: "cancel-receipt",
      label: "Cancel",
      availableWhen: ["recorded"],
    }
    expect(pickPrimaryAction([cancel], "recorded", false)).toBeUndefined()
  })
})

describe("extraActionGates", () => {
  const duplicate: DocumentActionDescriptor = {
    id: "duplicate",
    label: "Duplicate",
    availableWhen: ["sent", "cancelled"],
    noRecurrenceFrom: ["cancelled"],
  }

  it("offers no recurrence on a status that cannot feed one, even though duplicate is offered", () => {
    expect(extraActionGates(descriptor([duplicate]), "cancelled").recurrence).toBe(false)
    expect(extraActionGates(descriptor([duplicate]), "sent").recurrence).toBe(true)
  })
})

describe("isOfferedOnRecord - an action the record's own data rules out (#1544)", () => {
  const recordPayment: DocumentActionDescriptor = {
    id: "record-payment",
    label: "Record payment",
    availableWhen: ["approved"],
    unavailableWhen: { field: "documentKind", equals: "credit-note" },
  }

  it("withholds the payment from a credit note only", () => {
    expect(isOfferedOnRecord(recordPayment, undefined, { documentKind: "credit-note" })).toBe(false)
    expect(isOfferedOnRecord(recordPayment, undefined, { documentKind: "invoice" })).toBe(true)
    expect(isOfferedOnRecord(recordPayment, undefined, {})).toBe(true)
  })
})
