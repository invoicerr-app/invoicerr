import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { WidgetGrid } from "@/components/widgets/widget-grid"

describe("WidgetGrid on a phone", () => {
  // jsdom lays nothing out, so the column declaration is what can be checked.
  it("declares one column that a wide table cannot stretch", () => {
    const { container } = render(
      <WidgetGrid widgets={[]} isLoading location="statistics" emptyDataCy="statistics-empty" />,
    )

    expect(container.querySelector(".gap-5")).toHaveClass("grid", "grid-cols-1")
  })
})
