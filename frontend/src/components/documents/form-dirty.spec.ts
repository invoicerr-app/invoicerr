import { describe, expect, it } from "vitest"

import { hasUnsavedChanges } from "@/components/documents/form-dirty"
import type { DocumentFieldDescriptor } from "@/components/documents/types"

const fields: DocumentFieldDescriptor[] = [
  { key: "invoice", kind: "reference", label: "Invoice", entity: "invoice" },
  {
    key: "client",
    kind: "reference",
    label: "Client",
    entity: "client",
    lockedFromReference: { field: "invoice", entity: "invoice", sourceKey: "client" },
  },
  {
    key: "currency",
    kind: "select",
    label: "Currency",
    lockedFromReference: { field: "invoice", entity: "invoice", sourceKey: "currency" },
  },
]

describe("hasUnsavedChanges with locked fields", () => {
  const saved = { invoice: "inv-1" }

  it("ignores what the lock copied into a field the record left empty", () => {
    expect(hasUnsavedChanges({ invoice: "inv-1", client: "c-1", currency: "EUR" }, saved, fields)).toBe(false)
  })

  it("still sees another source being picked", () => {
    expect(hasUnsavedChanges({ invoice: "inv-2", client: "c-2" }, saved, fields)).toBe(true)
  })

  it("still sees a value typed while nothing locks the field", () => {
    expect(hasUnsavedChanges({ client: "c-1" }, {}, fields)).toBe(true)
  })

  it("still sees the lock replacing a different saved value", () => {
    const stored = { ...saved, client: "c-1" }
    expect(hasUnsavedChanges({ invoice: "inv-1", client: "c-2" }, stored, fields)).toBe(true)
  })
})
