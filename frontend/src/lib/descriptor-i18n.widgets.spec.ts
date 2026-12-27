import { createInstance } from "i18next"
import { describe, expect, it } from "vitest"

import en from "@/locales/en/translation.json"
import type { TableWidget } from "@/components/widgets/types"
import { descriptorWidgetLabel, translateWidget } from "./descriptor-i18n"

// A real i18next instance with its default separators: a fake `t` cannot see that the ":" of a
// widget id is read as a namespace separator (issue #1304).
const fr = {
  documents: {
    descriptors: {
      invoice: {
        widgets: {
          "invoice:count": { label: "Nombre de factures" },
          "invoice:issued-this-month": { labelPerCurrency: "Facturé ce mois-ci ({{currency}})" },
        },
      },
    },
  },
}

async function translator(lng: "en" | "fr") {
  const i18n = createInstance()
  await i18n.init({ lng, resources: { en: { translation: en }, fr: { translation: fr } } })
  return i18n.getFixedT(lng)
}

describe("descriptorWidgetLabel with a real i18next instance", () => {
  it("translates a widget whose id contains ':'", async () => {
    const t = await translator("fr")
    expect(descriptorWidgetLabel(t, "invoice:count", "Total invoices")).toBe("Nombre de factures")
  })

  it("translates a per-currency widget through one key", async () => {
    const t = await translator("fr")
    expect(descriptorWidgetLabel(t, "invoice:issued-this-month:EUR", "Invoiced this month (EUR)")).toBe(
      "Facturé ce mois-ci (EUR)",
    )
  })

  it.each([
    ["invoice:overdue-total", "Overdue invoices total"],
    ["invoice:pending-total:USD", "Pending invoices total (USD)"],
    ["invoice:collected:consolidated", "Collected this month (consolidated, converted)"],
    ["invoice:collected:consolidated", "Collected in period (consolidated, converted)"],
    ["quote:open-count", "Open quotes"],
    ["expense:in-period:consolidated", "Expenses in period (consolidated, converted)"],
    ["received-invoice:pending-amount:EUR", "Received invoices pending (EUR)"],
    ["document-schedule:upcoming", "Upcoming recurrences"],
  ])("has an English key matching the backend label of %s (%s)", async (id, label) => {
    const t = await translator("en")
    // A raw label the catalog cannot produce shows the result came from the key, not the fallback.
    const missing = "missing"
    const result = descriptorWidgetLabel(
      (key, options) => t(key, { ...options, defaultValue: missing }),
      id,
      label,
    )
    expect(result).toBe(label)
  })
})

describe("translateWidget on a table", () => {
  it.each([
    [
      "invoice:all",
      {
        issueDate: "Issue date",
        dueDate: "Due date",
        status: "Status",
        currency: "Currency",
        total: "Total",
        outstanding: "Outstanding",
      },
    ],
    [
      "quote:all",
      {
        issueDate: "Issue date",
        dueDate: "Due date",
        status: "Status",
        currency: "Currency",
        total: "Total (incl. VAT)",
      },
    ],
    [
      "expense:all",
      {
        date: "Date",
        description: "Description",
        category: "Category",
        amount: "Amount",
        currency: "Currency",
      },
    ],
    ["credit-note:all", { issueDate: "Issue date", invoice: "Invoice", currency: "Currency" }],
  ])("has an English key for every column of %s", async (id, labels) => {
    const t = await translator("en")
    const columns = Object.keys(labels).map((key) => ({ key, label: "raw" }))
    const widget = { id, kind: "table", label: "raw", columns, rows: [] } as TableWidget

    const table = translateWidget(t, widget) as TableWidget

    expect(Object.fromEntries(table.columns.map((column) => [column.key, column.label]))).toEqual(labels)
  })
})
