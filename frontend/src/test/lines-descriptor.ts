import type { DocumentTypeDescriptor } from "@/components/documents/types"

/** The `option` subfield, which only the quote descriptor declares (issue #373). */
export const OPTION_FIELD = { key: "option", kind: "text", label: "Option" }

/** Minimal line-shaped descriptor: a currency, and lines offering a single rate. */
export function linesDescriptor(rate: string, ...extraLineFields: object[]): DocumentTypeDescriptor {
  return {
    id: "t",
    label: "T",
    actions: [],
    fields: [
      { key: "currency", kind: "select", label: "Currency", options: [] },
      {
        key: "lines",
        kind: "array",
        label: "Lines",
        fields: [
          { key: "quantity", kind: "number", label: "Qty" },
          { key: "unitPrice", kind: "money", label: "Unit price", currencyField: "currency" },
          { key: "vatRate", kind: "select", label: "VAT", options: [{ value: rate, label: `${rate}%` }] },
          ...extraLineFields,
        ],
      },
    ],
  } as unknown as DocumentTypeDescriptor
}
