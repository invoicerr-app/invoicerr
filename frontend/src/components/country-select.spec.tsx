import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import CountrySelect from "@/components/country-select"

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

function optionLabels(props: Partial<Parameters<typeof CountrySelect>[0]> = {}) {
  render(<CountrySelect value={props.value ?? ""} onChange={vi.fn()} {...props} />)
  fireEvent.click(screen.getByRole("button"))
  return screen.queryAllByRole("option").map((option) => option.textContent ?? "")
}

describe("CountrySelect excludedCodes", () => {
  it("offers every country when nothing is excluded", () => {
    expect(optionLabels()).toContain("Portugal")
  })

  it("leaves an excluded country out of the list", () => {
    const labels = optionLabels({ excludedCodes: ["PT"] })
    expect(labels).not.toContain("Portugal")
    expect(labels).toContain("France")
  })

  it("still shows a saved value whose country is excluded", () => {
    expect(optionLabels({ excludedCodes: ["PT"], value: "Portugal" })).toContain("Portugal")
  })
})
