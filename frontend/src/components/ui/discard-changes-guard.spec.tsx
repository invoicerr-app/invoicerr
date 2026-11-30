import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useForm } from "react-hook-form"
import { describe, expect, it, vi } from "vitest"

import { useDiscardGuard } from "./discard-changes-guard"

/** Deliberately never reads `form.formState` itself: the hook alone has to prime react-hook-form's
 *  dirtiness tracking, or the very first close of a dirty form slips through without a confirm. */
function Harness({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const form = useForm({ defaultValues: { name: "" } })
  const { handleOpenChange, confirmDialog } = useDiscardGuard(form, onOpenChange, "guard")
  return (
    <>
      <input aria-label="name" {...form.register("name")} />
      <button type="button" onClick={() => handleOpenChange(true)}>
        open
      </button>
      <button type="button" onClick={() => handleOpenChange(false)}>
        close
      </button>
      {confirmDialog}
    </>
  )
}

async function renderGuard({ dirty }: { dirty: boolean }) {
  const onOpenChange = vi.fn()
  render(<Harness onOpenChange={onOpenChange} />)
  if (dirty) {
    await act(async () => {
      fireEvent.change(screen.getByLabelText("name"), { target: { value: "Léa" } })
    })
  }
  return onOpenChange
}

describe("useDiscardGuard", () => {
  it.each([
    { label: "opening a clean form", dirty: false, button: "open", expected: true },
    { label: "closing a clean form", dirty: false, button: "close", expected: false },
    { label: "opening a dirty form", dirty: true, button: "open", expected: true },
  ])("passes $label straight through to onOpenChange", async ({ dirty, button, expected }) => {
    const onOpenChange = await renderGuard({ dirty })

    fireEvent.click(screen.getByRole("button", { name: button }))

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(expected)
    expect(screen.queryByTestId("guard-discard-confirm")).not.toBeInTheDocument()
  })

  it("asks first when a dirty form is closed, on the very first attempt", async () => {
    const onOpenChange = await renderGuard({ dirty: true })

    fireEvent.click(screen.getByRole("button", { name: "close" }))

    expect(await screen.findByTestId("guard-discard-confirm")).toHaveTextContent("Discard changes?")
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it.each([
    { label: "Discard closes the form", testId: "guard-discard-confirm-btn", calls: [[false]] },
    { label: "Keep editing leaves it open", testId: "guard-discard-cancel", calls: [] },
  ])("$label and dismisses the confirm", async ({ testId, calls }) => {
    const onOpenChange = await renderGuard({ dirty: true })
    fireEvent.click(screen.getByRole("button", { name: "close" }))
    await screen.findByTestId("guard-discard-confirm")

    fireEvent.click(screen.getByTestId(testId))

    await waitFor(() => expect(screen.queryByTestId("guard-discard-confirm")).not.toBeInTheDocument())
    expect(onOpenChange.mock.calls).toEqual(calls)
  })
})
