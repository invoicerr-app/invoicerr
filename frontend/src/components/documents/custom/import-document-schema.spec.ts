import { describe, expect, it } from "vitest"

import type { DocumentFieldDescriptor } from "@/components/documents/types"
import { buildImportSchema, importDefaultValues } from "./import-document-schema"

const fields: DocumentFieldDescriptor[] = [
  { key: "invoice", kind: "text", label: "Invoice" },
  { key: "reason", kind: "text", label: "Reason", requiredIfAbsent: "invoice" },
]
const schema = buildImportSchema(fields, "number required")
const filled = { ...importDefaultValues(fields), reason: "Return", originalNumber: "OLD-1" }

describe("buildImportSchema", () => {
  it("keeps the original number and the transmission evidence", () => {
    const values = { ...filled, transmissionSdiId: "SDI-1", transmissionAtcud: "AT-1" }
    expect(schema.parse(values)).toMatchObject({
      originalNumber: "OLD-1",
      transmissionSdiId: "SDI-1",
      transmissionKsefNumber: "",
      transmissionPaReference: "",
      transmissionAtcud: "AT-1",
    })
  })

  it("refuses a blank original number", () => {
    const result = schema.safeParse({ ...filled, originalNumber: "   " })
    expect(result.error?.issues).toMatchObject([{ path: ["originalNumber"], message: "number required" }])
  })

  it("keeps the descriptor's conditional requirements", () => {
    const result = schema.safeParse({ ...filled, reason: "" })
    expect(result.error?.issues).toMatchObject([{ path: ["reason"] }])
  })
})
