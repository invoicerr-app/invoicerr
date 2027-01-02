import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { FormPageDialogFooter, type FormPageDialogFooterProps } from "./form-page-dialog-footer"

function renderFooter(props: Partial<FormPageDialogFooterProps> = {}) {
  return render(
    <FormPageDialogFooter
      presentation="dialog"
      submitting={false}
      submitLabel="Save"
      submitDisabled={false}
      onCancel={vi.fn()}
      onSubmit={vi.fn()}
      {...props}
    />,
  )
}

describe("FormPageDialogFooter", () => {
  it("keeps quieter actions and refusal reasons beside the running summary on a phone", () => {
    renderFooter({
      footerSummary: <span>€120.00</span>,
      footerStart: (
        <>
          <button type="button">Send later</button>
          <p>Country policy refuses sending here.</p>
        </>
      ),
    })

    // A phone stacks the bar into a two-column grid: the quieter actions are placed first and span
    // both columns, so they get their own full-width row above the summary and the primary action.
    // Before the fix this container carried `max-sm:hidden`, taking both the actions and their
    // refusal reasons off a phone screen.
    const quieterActions = screen.getByRole("button", { name: "Send later" }).parentElement
    expect(quieterActions).toHaveClass("empty:hidden", "max-sm:order-first", "max-sm:col-span-2")
    expect(quieterActions).not.toHaveClass("max-sm:hidden")
    expect(quieterActions?.parentElement).toHaveClass("max-sm:grid", "max-sm:grid-cols-[minmax(0,1fr)_auto]")
    expect(screen.getByText("Country policy refuses sending here.")).toBeInTheDocument()

    // The summary takes the first column of the bottom row and the primary action the second.
    expect(screen.getByText("€120.00").parentElement).toHaveClass("max-sm:col-start-1")
    expect(screen.getByRole("button", { name: "Save" }).parentElement).toHaveClass(
      "max-sm:col-start-2",
      "max-sm:ms-0",
    )
    // Cancel still gives way to the summary on a phone; the dialog's close control remains.
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass("max-sm:hidden")
  })

  it("leaves the single-row bar alone when there is no running summary", () => {
    renderFooter({ footerStart: <button type="button">Send later</button> })

    const quieterActions = screen.getByRole("button", { name: "Send later" }).parentElement
    expect(quieterActions?.parentElement).not.toHaveClass("max-sm:grid")
    expect(quieterActions).not.toHaveClass("max-sm:order-first")
    expect(screen.getByRole("button", { name: "Cancel" })).not.toHaveClass("max-sm:hidden")
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument()
  })

  it("keeps the bar pinned in the page presentation and wires cancel and submit", () => {
    const onCancel = vi.fn()
    const onSubmit = vi.fn()
    renderFooter({ presentation: "page", onCancel, onSubmit })

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(onCancel).toHaveBeenCalledOnce()
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Save" }).parentElement?.parentElement).toHaveClass(
      "sticky",
      "bottom-0",
    )
  })
})
