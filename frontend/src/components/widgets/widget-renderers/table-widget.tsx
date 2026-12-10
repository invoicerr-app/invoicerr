import { useTranslation } from "react-i18next"
import { DocumentTypeIcon } from "@/components/documents/document-type-icon"

import { DocumentStatusBadge } from "@/components/documents/document-status-badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

import { WidgetValue } from "@/components/widgets/widget-value"
import { AmountBasisCaption } from "./amount-basis"
import type { TableWidget } from "@/components/widgets/types"
import type { WidgetRendererProps } from "./registry"
import { interfaceLocale } from "@/lib/interface-locale"

/** One cell — a `status` column reads through the SAME badge every document list already shows for
 *  the exact same status (never a plain lowercase word next to the colored badge the list uses for
 *  that same fact), a number is right-aligned in the mono tabular face, everything else is plain
 *  text. A column key is a naming convention a contribution controls, not a document type — this
 *  never branches on which type built the table.
 *
 *  `optionsCount` (issue #373 follow-up) is the SAME convention: a row's own `total` cell is left
 *  absent whenever the backend has no single total to report (a quote offering 2+ options), and the
 *  row instead carries the plain NUMBER of options in a sibling key the columns array never lists -
 *  so this component, not the backend, turns it into a translated sentence, the same "backend sends
 *  the fact, the frontend translates it" split `status` already gets one line up. Reuses the exact
 *  i18n key the client portal already ships for the identical fact
 *  (`clientPortal.quotes.optionCount`, `pages/portal/index.tsx`) rather than adding a second one. */
function TableCellValue({
  columnKey,
  value,
  optionsCount,
}: {
  columnKey: string
  value: string | number | undefined
  optionsCount?: number
}) {
  const { t } = useTranslation()
  if (columnKey === "total" && typeof optionsCount === "number") {
    return <span>{t("clientPortal.quotes.optionCount", { count: optionsCount })}</span>
  }
  if (value === undefined || value === null || value === "") return <span>—</span>
  if (columnKey === "status" && typeof value === "string") {
    return <DocumentStatusBadge status={value} />
  }
  if (typeof value === "number") {
    return <span className="amount tabular-nums">{value.toLocaleString(interfaceLocale())}</span>
  }
  return <span>{value}</span>
}

/** The "statistics, all of it, in full detail" shape — every row a contribution decided to include,
 *  every column it decided to name. No sorting/filtering/pagination here: that is exactly the
 *  behavior document-list.tsx already gives every document TYPE's own saved records; this widget is
 *  a plain, honest table of whatever a contribution computed, nothing fancier assumed on top. */
export function TableWidgetRenderer({ widget }: WidgetRendererProps) {
  const { t } = useTranslation()
  const table = widget as TableWidget

  return (
    <Card className="col-span-full gap-0" data-cy={`widget-${table.id}`} data-widget-kind="table">
      <CardHeader className="border-b">
        <CardTitle className="font-heading text-xl font-normal text-foreground">
          <DocumentTypeIcon icon={table.icon} className="me-2 inline align-[-1px] text-muted-foreground" />
          {table.label}
        </CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        {table.rows.length === 0 ? (
          <WidgetValue className="m-4">
            <p className="text-sm text-muted-foreground">{t("widgets.table.empty")}</p>
          </WidgetValue>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {table.columns.map((column) => (
                  <TableHead key={column.key}>
                    {column.label}
                    <AmountBasisCaption
                      basis={column.basis}
                      dataCy={`widget-${table.id}-${column.key}-basis`}
                    />
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.rows.map((row, index) => (
                // Rows are a plain computed list with no id of their own — position is all there is,
                // the same discipline field-value.tsx's 'array' case documents for the same reason.
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are structural, not identified
                <TableRow key={index}>
                  {table.columns.map((column) => (
                    <TableCell key={column.key}>
                      <WidgetValue>
                        <TableCellValue
                          columnKey={column.key}
                          value={row[column.key]}
                          optionsCount={typeof row.optionsCount === "number" ? row.optionsCount : undefined}
                        />
                      </WidgetValue>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
