import { describe, expect, it } from "vitest"

import { selectedSourceRows } from "./use-linked-lines"

describe("selectedSourceRows", () => {
  const rows = [{ $rowId: "a" }, { $rowId: "b" }, { $rowId: "c" }]

  it("keeps the ticked rows in the source's order", () => {
    expect(selectedSourceRows(rows, ["c", "a"])).toEqual([{ $rowId: "a" }, { $rowId: "c" }])
  })

  it("is empty when nothing is ticked or the source has no rows", () => {
    expect(selectedSourceRows(rows, [])).toEqual([])
    expect(selectedSourceRows(undefined, ["a"])).toEqual([])
  })
})
