import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Button } from "./button"

describe("Button tooltip", () => {
  it("opens on a disabled button, through a focusable wrapper that keeps its sizing", async () => {
    render(
      <Button disabled tooltip="Disabled in demo mode" className="w-full text-link">
        Create API key
      </Button>,
    )
    const button = screen.getByRole("button", { name: "Create API key" })
    const wrapper = button.parentElement as HTMLElement

    expect(button).toBeDisabled()
    expect(wrapper).toHaveAttribute("tabindex", "0")
    expect(wrapper).toHaveClass("w-full")
    expect(wrapper).not.toHaveClass("text-link")
    fireEvent.focus(wrapper)
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Disabled in demo mode")
  })

  it("adds no wrapper to an enabled button", () => {
    const { container } = render(<Button tooltip="Save">Save</Button>)

    expect(container.firstElementChild).toBe(screen.getByRole("button"))
  })
})
