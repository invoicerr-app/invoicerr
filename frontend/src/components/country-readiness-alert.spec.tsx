import { readFileSync } from "node:fs"
import { join } from "node:path"

import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const useCountryReadiness = vi.fn()
vi.mock("@/hooks/use-country-readiness", () => ({
  useCountryReadiness: (...args: unknown[]) => useCountryReadiness(...args),
}))

import CountryReadinessAlert from "@/components/country-readiness-alert"

const COUNTRY_RULE_FORM = readFileSync(
  join(__dirname, "..", "..", "..", ".github", "ISSUE_TEMPLATE", "country_rule.yml"),
  "utf8",
)

function issueLink() {
  return new URL(screen.getByTestId("company-country-open-issue").getAttribute("href") ?? "")
}

function renderFor(
  readiness: { countryCode: string; present: string[]; missing: string[]; taxSystemKind?: string },
  countryName?: string,
) {
  useCountryReadiness.mockReturnValue({ data: { ...readiness, complete: false } })
  render(<CountryReadinessAlert countryCode={readiness.countryCode} countryName={countryName} />)
}

const CORE_MECHANISM_IDS = Array.from(
  readFileSync(
    join(__dirname, "../../../backend/src/modules/country-readiness/country-readiness.service.ts"),
    "utf8",
  )
    .split("const CORE_MECHANISMS")[1]
    .split("\n];")[0]
    .matchAll(/\bid: '([^']+)'/g),
  (match) => match[1],
)

describe("CountryReadinessAlert missing list", () => {
  beforeEach(() => useCountryReadiness.mockReset())

  it("names the sending channel rules in plain words", () => {
    renderFor({ countryCode: "US", present: [], missing: ["vat-rates", "channel-policy"] }, "United States")

    expect(screen.getByTestId("company-country-incomplete-alert")).toHaveTextContent(
      "VAT rates, sending channel rules",
    )
  })

  it("never shows the internal id of a mechanism the backend can report", () => {
    expect(CORE_MECHANISM_IDS).toContain("channel-policy")
    renderFor({ countryCode: "US", present: [], missing: CORE_MECHANISM_IDS }, "United States")

    const alert = screen.getByTestId("company-country-incomplete-alert")
    for (const id of CORE_MECHANISM_IDS) expect(alert).not.toHaveTextContent(id)
  })
})

describe("CountryReadinessAlert issue link", () => {
  beforeEach(() => useCountryReadiness.mockReset())

  it("opens the country rule form with the title and the rule pre-filled", () => {
    renderFor(
      { countryCode: "PT", present: ["country-policy"], missing: ["vat-rates", "tax-systems"] },
      "Portugal",
    )

    const url = issueLink()
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/invoicerr-app/invoicerr/issues/new")
    expect(url.searchParams.get("template")).toBe("country_rule.yml")
    expect(url.searchParams.get("title")).toBe("Support request for Portugal (PT)")
    expect(url.searchParams.get("rule")).toBe(
      "Country: Portugal (PT)\nAlready supported: document rules\nMissing: VAT rates, tax system",
    )
    expect(url.searchParams.has("body")).toBe(false)
  })

  it("names the rates of a sales tax country as sales tax rates", () => {
    renderFor({ countryCode: "US", present: [], missing: ["vat-rates"], taxSystemKind: "SALES_TAX" })

    expect(issueLink().searchParams.get("rule")).toContain("Missing: sales tax rates")
  })

  it("selects the country in the form when the country already has a data file", () => {
    renderFor({ countryCode: "PT", present: ["country-policy"], missing: ["vat-rates"] }, "Portugal")

    const country = issueLink().searchParams.get("country")
    expect(country).toBe("Portugal (PT)")
    expect(COUNTRY_RULE_FORM).toContain(`        - ${country}\n`)
  })

  it("selects Other when the country has no data file at all", () => {
    renderFor({ countryCode: "BE", present: [], missing: ["country-policy", "vat-rates"] }, "Belgique")

    const url = issueLink()
    const country = url.searchParams.get("country")
    expect(country).toBe("Other (say which in the rule below)")
    expect(COUNTRY_RULE_FORM).toContain(`        - ${country}\n`)
    expect(url.searchParams.get("rule")).toContain("Country: Belgique (BE)")
  })
})

describe("CountryReadinessAlert for a country with no document rules", () => {
  beforeEach(() => useCountryReadiness.mockReset())

  it("says that no document can be created", () => {
    renderFor({ countryCode: "BE", present: [], missing: ["country-policy"] }, "Belgium")

    expect(screen.getByTestId("company-country-incomplete-alert")).toHaveTextContent(
      "Invoicerr does not support this country yet: you will not be able to create quotes, invoices or other documents.",
    )
  })
})
