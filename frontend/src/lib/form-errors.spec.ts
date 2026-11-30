import { describe, expect, it, vi } from "vitest"

import { applyZodIssues } from "@/lib/form-errors"

describe("applyZodIssues", () => {
  it("sets a manual error on each top-level field and returns the first one", () => {
    const form = { setError: vi.fn() }

    const first = applyZodIssues(form, [
      { path: ["name"], message: "Required" },
      { path: ["contacts", 0, "email"], message: "Invalid email" },
    ])

    expect(first).toBe("name")
    expect(form.setError.mock.calls).toEqual([
      ["name", { type: "manual", message: "Required" }],
      ["contacts", { type: "manual", message: "Invalid email" }],
    ])
  })

  it.each([
    { label: "no issues", issues: [] },
    { label: "only root-level issues", issues: [{ path: [], message: "Root" }] },
    { label: "only index-rooted issues", issues: [{ path: [0], message: "First row" }] },
  ])("sets nothing and returns undefined for $label", ({ issues }) => {
    const form = { setError: vi.fn() }

    expect(applyZodIssues(form, issues)).toBeUndefined()
    expect(form.setError).not.toHaveBeenCalled()
  })

  it("returns the first named field even when an unnamed issue comes before it", () => {
    const form = { setError: vi.fn() }

    const first = applyZodIssues(form, [
      { path: [], message: "Root" },
      { path: ["price"], message: "Too low" },
    ])

    expect(first).toBe("price")
  })
})
