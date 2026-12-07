import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"

import { NumberFormatsSection } from "@/pages/(app)/settings/_components/number-formats.section"
import { jsonResponse } from "@/test/json-response"
import type { CompanyNumberFormat, CompanyNumberFormats } from "@/types"

function format(overrides: Partial<CompanyNumberFormat>): CompanyNumberFormat {
  return {
    typeId: "invoice",
    pattern: "INV-{year}-{number:4}",
    source: "country-policy",
    countryPattern: "INV-{year}-{number:4}",
    nextNumber: 1,
    nextDisplayNumber: "INV-2026-0001",
    rationale: "Rationale",
    unconstrained: null,
    supersededRunningSeries: null,
    constraints: [],
    reset: "never",
    resetProvenance: { kind: "unverified", resolutionNote: "Note" },
    ...overrides,
  }
}

function renderWith(formats: CompanyNumberFormat[]) {
  const body: CompanyNumberFormats = {
    countryCode: "FR",
    runningSeries: null,
    formats,
    unavailableReason: null,
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(body, 200)),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <NumberFormatsSection />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("NumberFormatsSection reset source", () => {
  it("says no rule applies when no rule governs the document number", async () => {
    renderWith([format({ typeId: "quote", unconstrained: "No text constrains the number of a quote." })])

    const note = await screen.findByText("No text constrains the number of a quote.")
    const row = note.closest('[data-cy="number-format-quote"]') as HTMLElement
    const resetSource = row.querySelector('[data-cy="number-format-reset-source"]')
    expect(resetSource?.textContent).toContain("no rule in this country")
    expect(resetSource?.textContent).not.toContain("source not yet confirmed")
  })

  it("keeps 'not yet confirmed' when a constrained document's reset is still unsettled", async () => {
    renderWith([
      format({
        typeId: "credit-note",
        constraints: [
          {
            id: "c1",
            summary: "Sequential number",
            maxLength: null,
            provenance: { kind: "legal", sourceText: "Text", sourceCheckedAt: "2026-09-28" },
          },
        ],
      }),
    ])

    const summary = await screen.findByText("Sequential number")
    const row = summary.closest('[data-cy="number-format-credit-note"]') as HTMLElement
    // The reset badge also reads "Never restarts", so target the explanatory line by its data-cy.
    const resetSource = row.querySelector('[data-cy="number-format-reset-source"]')
    expect(resetSource?.textContent).toMatch(/never restarts/i)
    expect(resetSource?.textContent).toContain("source not yet confirmed")
  })
})
