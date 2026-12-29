import { describe, expect, it } from "vitest"

import { resolveInstanceAmount, resolveRowAmount } from "./list-amount"
import type { DocumentInstance, DocumentTypeDescriptor } from "./types"

/**
 * The list row's figure comes from two generic readings and nothing else — line rows summed like
 * the totals card, or a top-level money field — so a type that fits neither shows no amount rather
 * than an invented one. Descriptors below are the minimal shapes the two readings look at.
 */
function descriptor(fields: DocumentTypeDescriptor["fields"]): DocumentTypeDescriptor {
  return { id: "t", label: "T", fields, actions: [] } as unknown as DocumentTypeDescriptor
}

const withLines = descriptor([
  { key: "currency", kind: "select", label: "Currency", options: [] },
  {
    key: "lines",
    kind: "array",
    label: "Lines",
    fields: [
      { key: "quantity", kind: "number", label: "Qty" },
      { key: "unitPrice", kind: "money", label: "Unit price", currencyField: "currency" },
      { key: "vatRate", kind: "select", label: "VAT", options: [{ value: "20", label: "20%" }] },
    ],
  },
] as unknown as DocumentTypeDescriptor["fields"])

describe("resolveRowAmount", () => {
  it("sums line rows into the gross total, in the document's own currency", () => {
    const amount = resolveRowAmount(withLines, {
      currency: "EUR",
      lines: [{ quantity: 2, unitPrice: 100, vatRate: "20" }],
    })
    expect(amount).toEqual({ minor: 24000, currency: "EUR" })
  })

  it("sums a catalog-id VAT rate into the gross total instead of counting it as net-only", () => {
    const withCatalogIdVatRate = descriptor([
      { key: "currency", kind: "select", label: "Currency", options: [] },
      {
        key: "lines",
        kind: "array",
        label: "Lines",
        fields: [
          { key: "quantity", kind: "number", label: "Qty" },
          { key: "unitPrice", kind: "money", label: "Unit price", currencyField: "currency" },
          {
            key: "vatRate",
            kind: "select",
            label: "VAT",
            options: [{ value: "it-standard", label: "22% — Ordinaria" }],
            legacyOptions: [{ value: "22", label: "22% — Ordinaria" }],
          },
        ],
      },
    ] as unknown as DocumentTypeDescriptor["fields"])
    const amount = resolveRowAmount(withCatalogIdVatRate, {
      currency: "EUR",
      lines: [{ quantity: 2, unitPrice: 100, vatRate: "it-standard" }],
    })
    expect(amount).toEqual({ minor: 24400, currency: "EUR" })
  })

  it("falls back to the first top-level money field when there are no line rows", () => {
    const expense = descriptor([
      { key: "amount", kind: "money", label: "Amount", currencyField: "currency" },
      { key: "currency", kind: "select", label: "Currency", options: [] },
    ] as unknown as DocumentTypeDescriptor["fields"])
    expect(resolveRowAmount(expense, { amount: 12.5, currency: "EUR" })).toEqual({
      minor: 1250,
      currency: "EUR",
      fieldKey: "amount",
    })
  })

  it("shows nothing rather than guessing when neither reading applies", () => {
    expect(resolveRowAmount(withLines, { currency: "EUR", lines: [] })).toBeNull()
    const noMoney = descriptor([
      { key: "title", kind: "text", label: "Title" },
    ] as unknown as DocumentTypeDescriptor["fields"])
    expect(resolveRowAmount(noMoney, { title: "x" })).toBeNull()
  })

  // Issue #507 - a linked credit note's own `lines` are empty by construction; the backend's
  // `derivedTotals` (priced from the invoice it corrects) is its amount.
  it("shows the backend's derived totals over the document's own empty lines", () => {
    const derivedTotals = {
      currency: "EUR",
      netMinor: 54000,
      vatMinor: 10800,
      grossMinor: 64800,
      vatBreakdown: [{ ratePercent: 20, baseMinor: 54000, vatMinor: 10800 }],
      warnings: [],
    }
    expect(resolveRowAmount(withLines, { currency: "EUR", lines: [] }, null, derivedTotals)).toEqual({
      minor: 64800,
      currency: "EUR",
    })
  })

  it("shows the total the record states itself, over an earlier money field and over the lines", () => {
    const received = {
      ...descriptor([
        { key: "currency", kind: "select", label: "Currency", options: [] },
        { key: "netAmount", kind: "money", label: "Net", currencyField: "currency" },
        { key: "grossAmount", kind: "money", label: "Gross", currencyField: "currency" },
        ...withLines.fields.filter((field) => field.key === "lines"),
      ] as DocumentTypeDescriptor["fields"]),
      statedTotalField: "grossAmount",
    }
    const data = { currency: "EUR", netAmount: 100, grossAmount: 120 }
    const stated = { minor: 12000, currency: "EUR", fieldKey: "grossAmount" }
    expect(resolveRowAmount(received, data)).toEqual(stated)
    expect(resolveRowAmount(received, { ...data, lines: [{ quantity: 1, unitPrice: 100 }] })).toEqual(stated)
  })
})

describe("resolveInstanceAmount, stated total and line rounding together", () => {
  const type = {
    ...descriptor([
      { key: "currency", kind: "select", label: "Currency", options: [] },
      { key: "grossAmount", kind: "money", label: "Gross", currencyField: "currency" },
      {
        key: "lines",
        kind: "array",
        label: "Lines",
        fields: [
          { key: "option", kind: "text", label: "Option" },
          { key: "quantity", kind: "number", label: "Qty" },
          { key: "unitPrice", kind: "money", label: "Unit price", currencyField: "currency" },
          { key: "vatRate", kind: "select", label: "VAT", options: [{ value: "20", label: "20%" }] },
        ],
      },
    ] as unknown as DocumentTypeDescriptor["fields"]),
    statedTotalField: "grossAmount",
  }
  const line = { quantity: 3, unitPrice: 0.334, vatRate: "20" }
  const amountOf = (data: Record<string, unknown>, linePriceRoundedFirst: boolean, acceptedOption?: string) =>
    resolveInstanceAmount(type, {
      data: { currency: "EUR", ...data },
      linePriceRoundedFirst,
      acceptedOption,
    } as unknown as DocumentInstance)?.minor

  it.each([
    [true, 119],
    [false, 120],
  ])("price rounded first %s: the stated total wins, else the lines follow the rule", (rule, minor) => {
    const options = [
      { ...line, option: "A" },
      { ...line, option: "B", quantity: 30 },
    ]
    expect(amountOf({ grossAmount: 5, lines: [line] }, rule)).toBe(500)
    expect(amountOf({ lines: [line] }, rule)).toBe(minor)
    expect(amountOf({ lines: options }, rule, "A")).toBe(minor)
  })
})
