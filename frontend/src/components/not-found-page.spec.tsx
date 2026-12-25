import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { describe, expect, it } from "vitest"

import NotFound from "@/pages/404"

describe("404 page", () => {
  it("says the page does not exist and links back into the app", () => {
    render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>,
    )

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Back to the dashboard" })).toHaveAttribute("href", "/")
  })
})
