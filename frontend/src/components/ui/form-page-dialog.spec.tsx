import { render, screen } from "@testing-library/react"
import { useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

import { FormPageDialog } from "./form-page-dialog"

const sections = [{ id: "details", label: "Details", fields: [], render: () => null }]

function Harness({ presentation }: { presentation: "dialog" | "page" }) {
  const form = useForm()
  return (
    <FormPageDialog
      sections={sections}
      form={form}
      onSubmit={vi.fn()}
      submitLabel="Save"
      open
      onOpenChange={vi.fn()}
      title="New invoice"
      presentation={presentation}
    />
  )
}

describe("FormPageDialog section headings", () => {
  it.each([
    // A routed page is named by the header's h1, so its sections come right below it.
    { presentation: "page" as const, level: 2 },
    // A dialog names itself with an h2, so its sections sit one level lower.
    { presentation: "dialog" as const, level: 3 },
  ])("uses level $level in $presentation presentation", ({ presentation, level }) => {
    render(<Harness presentation={presentation} />)

    expect(screen.getByRole("heading", { name: "Details", level })).toBeInTheDocument()
  })
})
