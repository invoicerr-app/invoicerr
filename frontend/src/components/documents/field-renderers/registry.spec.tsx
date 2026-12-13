import { render, screen } from "@testing-library/react"
import { useForm } from "react-hook-form"
import { describe, expect, it } from "vitest"

import { DocumentField } from "@/components/documents/document-field"
import type { DocumentFieldDescriptor } from "@/components/documents/types"
import { Form } from "@/components/ui/form"

import { getFieldRenderer } from "./registry"

/** The core kinds field-renderers/index.ts registers. test/setup.ts imports that module once for its
 *  side effect, the same way main.tsx does for the app, so nothing here imports it directly. */
const CORE_KINDS = [
  "text",
  "longText",
  "number",
  "money",
  "date",
  "boolean",
  "select",
  "reference",
  "array",
  "rowSelection",
  "hiddenReference",
  "file",
]

describe("field renderer registry", () => {
  it.each(CORE_KINDS)("resolves the core kind %s", (kind) => {
    expect(getFieldRenderer(kind)).toBeDefined()
  })

  it("resolves nothing for an unregistered kind", () => {
    expect(getFieldRenderer("plugin:never.registered")).toBeUndefined()
  })
})

function NotesForm({ field }: { field: DocumentFieldDescriptor }) {
  const methods = useForm<{ notes: string }>({ defaultValues: { notes: "Hello" } })
  return (
    <Form {...methods}>
      <DocumentField field={field} name="notes" />
    </Form>
  )
}

describe("DocumentField without document-form", () => {
  it("renders a core kind through the registry", () => {
    render(<NotesForm field={{ key: "notes", kind: "text", label: "Notes" }} />)

    expect(screen.getByTestId("document-field-notes-input")).toBeInTheDocument()
    expect(screen.queryByTestId("document-field-notes-unsupported")).toBeNull()
  })

  it("shows an unregistered kind as unsupported", () => {
    render(<NotesForm field={{ key: "notes", kind: "plugin:never.registered", label: "Notes" }} />)

    expect(screen.getByTestId("document-field-notes-unsupported")).toBeInTheDocument()
  })
})
