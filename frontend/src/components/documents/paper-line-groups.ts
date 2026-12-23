import type { DocumentOptionTotals } from "@/components/documents/document-totals"
import { commonLinesOf, linesForOption } from "@/components/documents/quote-options"
import type { ClientDocumentTotals } from "@/components/documents/totals-calculator"

export interface PaperLineGroup {
  key: string
  option: string | null
  isCommon: boolean
  /** Each line with its position in the document, which is what the totals index rows by. */
  lines: { row: Record<string, unknown>; index: number }[]
  totals: ClientDocumentTotals | null
}

/**
 * The sheet's lines, grouped as the PDF groups them (backend `render-html.ts`): the common lines
 * first, with no total of their own, then each option with its total. Without options, one
 * untitled group holding every line.
 */
export function paperLineGroups(
  rows: Record<string, unknown>[],
  optionTotals: DocumentOptionTotals[] | null,
): PaperLineGroup[] {
  const lines = rows.map((row, index) => ({ row, index }))
  if (!optionTotals) return [{ key: "all", option: null, isCommon: false, lines, totals: null }]

  const common = new Set(commonLinesOf(rows))
  const commonGroup: PaperLineGroup[] = common.size
    ? [
        {
          key: "common",
          option: null,
          isCommon: true,
          lines: lines.filter(({ row }) => common.has(row)),
          totals: null,
        },
      ]
    : []
  return [
    ...commonGroup,
    ...optionTotals.map(({ option, totals }) => {
      const own = new Set(linesForOption(rows, option).filter((row) => !common.has(row)))
      return {
        key: `option-${option}`,
        option,
        isCommon: false,
        lines: lines.filter(({ row }) => own.has(row)),
        totals,
      }
    }),
  ]
}
