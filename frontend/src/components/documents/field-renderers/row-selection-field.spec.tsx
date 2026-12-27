import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, waitFor } from "@testing-library/react"
import { FormProvider, useForm } from "react-hook-form"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { DocumentFieldDescriptor } from "@/components/documents/types"
import { jsonResponse } from "@/test/json-response"

import { RowSelectionField } from "./row-selection-field"

const field: DocumentFieldDescriptor = {
  key: "correctedLines",
  kind: "rowSelection",
  label: "Corrected lines",
  sourceField: "invoice",
  sourceEntity: "invoice",
  sourceArrayField: "lines",
}

const sourceDescriptor = {
  id: "invoice",
  label: "Invoice",
  statuses: [],
  initialStatus: "draft",
  actions: [],
  fields: [
    {
      key: "lines",
      kind: "array",
      label: "Lines",
      fields: [
        { key: "description", kind: "text", label: "Designation", required: true },
        { key: "articleId", kind: "hiddenReference", label: "Article", entity: "article" },
        { key: "quantity", kind: "number", label: "Quantity", required: true },
        { key: "unit", kind: "text", label: "Unit", suggestedValues: [{ value: "hour", label: "Hour" }] },
        { key: "unitPrice", kind: "money", label: "Unit price", required: true, currencyField: "currency" },
        { key: "vatRate", kind: "select", label: "VAT rate", options: [] },
        { key: "discountPercent", kind: "number", label: "Discount %" },
      ],
    },
  ],
}

function Harness({ checked = [] }: Readonly<{ checked?: string[] }>) {
  const form = useForm({ defaultValues: { invoice: "inv-1", currency: "EUR", correctedLines: checked } })
  return (
    <FormProvider {...form}>
      <RowSelectionField field={field} name="correctedLines" documentTypeId="credit-note" />
    </FormProvider>
  )
}

afterEach(() => vi.unstubAllGlobals())

describe("<RowSelectionField>", () => {
  it("lists each source row with its labels, in the source type's field order", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input), "http://localhost")
        if (pathname === "/api/documents/types/invoice") return jsonResponse(sourceDescriptor)
        return jsonResponse({
          sourceTypeId: "invoice",
          sourceArrayField: "lines",
          rows: [
            {
              id: "row-1",
              // Storage order, as the database returns it.
              data: {
                unit: "hour",
                vatRate: "20%",
                quantity: 3,
                unitPrice: 33.33,
                description: "Consulting",
                articleId: "article-1",
                discountPercent: 0,
              },
            },
          ],
        })
      }),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Harness />
      </QueryClientProvider>,
    )

    const row = await waitFor(() => {
      const element = document.querySelector('[data-cy="document-field-correctedLines-row-row-1"]')
      expect(element).not.toBeNull()
      return element as HTMLElement
    })
    await waitFor(() => expect(row.textContent).toContain("Quantity"))
    const text = row.textContent ?? ""
    expect(text).toMatch(/^Consulting/)
    expect(text).toMatch(/Quantity\s*3/)
    expect(text).toMatch(/Unit\s*Hour/)
    expect(text).toMatch(/Unit price\s*\D*33\.33/)
    expect(text).toMatch(/VAT rate\s*20%/)
    expect(text).not.toContain("Discount")
    expect(text).not.toContain("article-1")
  })

  it("says the lines could not be loaded instead of listing checkboxes with no text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input), "http://localhost")
        if (pathname === "/api/documents/types/invoice") return jsonResponse({ message: "boom" }, 500)
        return jsonResponse({
          sourceTypeId: "invoice",
          sourceArrayField: "lines",
          rows: [{ id: "row-1", data: { description: "Consulting", quantity: 3 } }],
        })
      }),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Harness />
      </QueryClientProvider>,
    )

    await waitFor(() =>
      expect(document.querySelector('[data-cy="document-field-correctedLines-error"]')).not.toBeNull(),
    )
    expect(document.querySelector('input[type="checkbox"]')).toBeNull()
  })

  it("does not call a checked line unavailable when the rows could not be loaded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input), "http://localhost")
        if (pathname === "/api/documents/types/invoice") return jsonResponse(sourceDescriptor)
        return jsonResponse({ message: "boom" }, 500)
      }),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Harness checked={["row-1"]} />
      </QueryClientProvider>,
    )

    await waitFor(() =>
      expect(document.querySelector('[data-cy="document-field-correctedLines-error"]')).not.toBeNull(),
    )
    expect(document.querySelector('[data-cy="document-field-correctedLines-empty"]')).toBeNull()
    expect(document.querySelector('[data-cy="document-field-correctedLines-missing-row-1"]')).toBeNull()
  })
})
