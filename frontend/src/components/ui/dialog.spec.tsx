import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it } from "vitest"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog"

/** A dialog opened from state by a plain button, with no `DialogTrigger`. */
function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Add client
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>New client</DialogTitle>
          <DialogDescription>Client details</DialogDescription>
          {/* biome-ignore lint/a11y/noAutofocus: the case under test */}
          <input aria-label="Name" autoFocus />
        </DialogContent>
      </Dialog>
    </>
  )
}

describe("Dialog focus", () => {
  it("returns focus to the opening button after Escape", async () => {
    render(<Harness />)
    const opener = screen.getByRole("button", { name: "Add client" })
    opener.focus()
    fireEvent.click(opener)

    const field = screen.getByRole("textbox", { name: "Name" })
    expect(field).toHaveFocus()
    fireEvent.keyDown(field, { key: "Escape" })

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("leaves focus on an element that took it while the dialog was closing", async () => {
    render(
      <>
        <Harness />
        <button type="button">Elsewhere</button>
      </>,
    )
    const opener = screen.getByRole("button", { name: "Add client" })
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" })
    opener.focus()
    fireEvent.click(opener)

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Name" }), { key: "Escape" })
    // The content is gone, but Radix only runs its close auto focus on the next macrotask.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    elsewhere.focus()
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(elsewhere).toHaveFocus()
  })
})
