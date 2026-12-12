import { describe, expect, it } from "vitest"

import type { CompanyProfileAttribute } from "@/types"

import {
  derivedProfileValue,
  isProfileAttributeAsked,
  profileValuesForDisplay,
} from "./company-profile-values"

const vatRegime: CompanyProfileAttribute = {
  key: "vatRegime",
  label: "VAT regime",
  values: [
    { value: "FRANCHISE", label: "Exempt" },
    { value: "NORMAL", label: "Normal" },
  ],
  derived: { source: "exemptVat", whenTrue: "FRANCHISE", whenFalse: "NORMAL" },
}

const vatDebitsOption: CompanyProfileAttribute = {
  key: "vatDebitsOption",
  label: "Option for VAT on debits",
  values: [
    { value: "EXERCISED", label: "Exercised" },
    { value: "NOT_EXERCISED", label: "Not exercised" },
  ],
  askedWhen: { vatRegime: ["NORMAL"] },
}

const sizeCategory: CompanyProfileAttribute = {
  key: "sizeCategory",
  label: "Size category",
  values: [{ value: "SME", label: "SME" }],
}

const attributes = [sizeCategory, vatRegime, vatDebitsOption]

describe("company profile values on the settings screen", () => {
  it("derives the VAT regime from the live switch, not from the stored values", () => {
    const stored = { vatRegime: "NORMAL" }

    expect(profileValuesForDisplay(attributes, stored, {}, true).vatRegime).toBe("FRANCHISE")
    expect(profileValuesForDisplay(attributes, stored, {}, false).vatRegime).toBe("NORMAL")
  })

  it("hides the debits option as soon as the switch turns the derived regime to the exempt scheme", () => {
    const values = profileValuesForDisplay(attributes, { vatDebitsOption: "EXERCISED" }, {}, true)

    expect(isProfileAttributeAsked(vatDebitsOption, values)).toBe(false)
  })

  it("keeps the debits option while the live switch leaves the normal regime in force", () => {
    const values = profileValuesForDisplay(attributes, {}, {}, false)

    expect(isProfileAttributeAsked(vatDebitsOption, values)).toBe(true)
  })

  it("keeps an undeclared dependency's question visible", () => {
    expect(isProfileAttributeAsked(vatDebitsOption, {})).toBe(true)
  })

  it("carries a declared regime when the derived attribute has no fallback value", () => {
    // The real fr.json vatRegime derives only when the company is exempt; with the switch off the
    // attribute stays a declared question and must keep the company's own answer.
    const regimeWithoutFallback: CompanyProfileAttribute = {
      key: "vatRegime",
      label: "VAT regime",
      values: [
        { value: "FRANCHISE", label: "Exempt" },
        { value: "REAL_MONTHLY", label: "Normal, monthly" },
      ],
      derived: { source: "exemptVat", whenTrue: "FRANCHISE" },
    }
    const stored = { vatRegime: "REAL_MONTHLY" }

    expect(profileValuesForDisplay([regimeWithoutFallback], stored, {}, false).vatRegime).toBe("REAL_MONTHLY")
    expect(profileValuesForDisplay([regimeWithoutFallback], stored, {}, true).vatRegime).toBe("FRANCHISE")
  })

  it("reads a derived attribute from its source alone, never from a declared answer", () => {
    const regimeWithoutFallback: CompanyProfileAttribute = {
      ...vatRegime,
      derived: { source: "exemptVat", whenTrue: "FRANCHISE" },
    }

    expect(derivedProfileValue(regimeWithoutFallback, false)).toBeUndefined()
    expect(derivedProfileValue(regimeWithoutFallback, true)).toBe("FRANCHISE")
    expect(derivedProfileValue(vatRegime, false)).toBe("NORMAL")
    expect(derivedProfileValue(sizeCategory, true)).toBeUndefined()
    // The declared answer is carried for display, yet the attribute stays a question.
    expect(
      profileValuesForDisplay([regimeWithoutFallback], {}, { vatRegime: "REAL_MONTHLY" }, false).vatRegime,
    ).toBe("REAL_MONTHLY")
  })

  it("does not let a hidden answer satisfy a second-level condition", () => {
    const first: CompanyProfileAttribute = {
      key: "firstQuestion",
      label: "First question",
      values: [
        { value: "NARROW", label: "Narrow" },
        { value: "BROAD", label: "Broad" },
      ],
    }
    const second: CompanyProfileAttribute = {
      key: "secondQuestion",
      label: "Second question",
      values: [{ value: "ANSWERED", label: "Answered" }],
      askedWhen: { firstQuestion: ["BROAD"] },
    }
    const third: CompanyProfileAttribute = {
      key: "thirdQuestion",
      label: "Third question",
      values: [{ value: "ANSWERED", label: "Answered" }],
      askedWhen: { secondQuestion: ["ANSWERED"] },
    }
    const chained = [first, second, third]

    const values = profileValuesForDisplay(
      chained,
      {},
      { firstQuestion: "NARROW", secondQuestion: "ANSWERED", thirdQuestion: "ANSWERED" },
      false,
    )

    expect(values).toEqual({ firstQuestion: "NARROW", thirdQuestion: "ANSWERED" })
    expect(isProfileAttributeAsked(second, values)).toBe(false)
    expect(isProfileAttributeAsked(third, values)).toBe(true)
  })
})
