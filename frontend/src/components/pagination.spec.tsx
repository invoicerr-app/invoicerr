import { render, screen } from "@testing-library/react"
import i18n from "i18next"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import BetterPagination from "./pagination"

// A language of our own, so the labels can only come from `t`.
beforeAll(async () => {
  i18n.addResourceBundle("fr", "translation", {
    pagination: { previous: "Précédent", next: "Suivant" },
  })
  await i18n.changeLanguage("fr")
})

afterAll(async () => {
  await i18n.changeLanguage("en")
})

describe("BetterPagination", () => {
  it("translates the previous and next labels", () => {
    render(<BetterPagination pageCount={3} page={2} setPage={() => undefined} />)

    expect(screen.getByText("Précédent")).toBeInTheDocument()
    expect(screen.getByText("Suivant")).toBeInTheDocument()
  })
})
