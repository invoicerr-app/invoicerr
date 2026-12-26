import { describe, expect, it } from "vitest"

import en from "@/locales/en/translation.json"

function strings(node: unknown): string[] {
    if (typeof node === "string") return [node]
    return node && typeof node === "object" ? Object.values(node).flatMap(strings) : []
}

// DPR 633/72 is repealed on 2027-01-01: a text citing its art. 26 must also name the replacement.
describe("English texts citing art. 26 DPR 633/72", () => {
    const citing = strings(en).filter((text) => text.includes("Art. 26 DPR 633/72"))

    it("also cite art. 92 D.Lgs. 10/2026 from 2027-01-01", () => {
        expect(citing).toHaveLength(3)
        for (const text of citing) expect(text).toContain("from 2027-01-01, art. 92 D.Lgs. 10/2026")
    })
})
