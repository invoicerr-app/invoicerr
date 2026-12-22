import { describe, expect, it } from "vitest"

import { decodeOfxText, parseOfxAmount } from "./statement-ofx"

describe("OFX preview values", () => {
  it("reads comma and period decimals, and refuses thousands separators", () => {
    expect(parseOfxAmount("-45,90")).toBe(-45.9)
    expect(parseOfxAmount("+1200.00")).toBe(1200)
    expect(parseOfxAmount("1,200.00")).toBeNull()
    expect(parseOfxAmount(null)).toBeNull()
  })

  it("decodes entities once", () => {
    expect(decodeOfxText("A &amp; B &#233; &amp;lt;")).toBe("A & B é &lt;")
  })

  it("leaves NUL and surrogate entities as written", () => {
    const raw = "&#0; &#x0; &#xD800; &#57343;"
    expect(decodeOfxText(raw)).toBe(raw)
  })
})
