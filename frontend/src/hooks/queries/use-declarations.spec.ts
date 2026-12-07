import { describe, expect, it } from "vitest"

import { filenameFromDisposition } from "./use-declarations"

describe("filenameFromDisposition", () => {
  it("reads the quoted file name", () => {
    expect(filenameFromDisposition('attachment; filename="a-2026-03.csv"', "x.csv")).toBe("a-2026-03.csv")
  })

  it("falls back when the header is missing or has no file name", () => {
    expect(filenameFromDisposition(null, "x.csv")).toBe("x.csv")
    expect(filenameFromDisposition("attachment", "x.csv")).toBe("x.csv")
  })
})
