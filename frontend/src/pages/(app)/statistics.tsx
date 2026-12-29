import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

import { FilterChip, FilterChipGroup } from "@/components/filter-chips"
import { WidgetGrid } from "@/components/widgets/widget-grid"
import type { TableWidget, Widget } from "@/components/widgets/types"
import { useStatisticsWidgets } from "@/hooks/queries"
import { usePageHeader } from "@/hooks/use-page-header"
import { isInPeriod, type Period, PERIODS } from "@/lib/statistics-period"

/** The first column whose values look like an ISO date (`YYYY-MM-DD…`) — a generic, KIND-based
 *  heuristic, never a document-type rule: any statistics table a future contribution adds is
 *  filtered by period automatically the moment one of its own columns carries dates, with no change
 *  here. A table with no such column (none exist yet) is simply left alone by `applyPeriod` below. */
function dateColumnKey(table: TableWidget): string | null {
  for (const column of table.columns) {
    const sample = table.rows.find((row) => typeof row[column.key] === "string" && row[column.key] !== "")
    if (sample && /^\d{4}-\d{2}-\d{2}/.test(String(sample[column.key]))) return column.key
  }
  return null
}

/**
 * Restricts every TABLE widget's rows to the selected period, by whichever of its own columns holds
 * a date. Metric and shortList widgets are left untouched on purpose — their own figures are either
 * already scoped to a period by the contribution that built them ("Invoiced this month") or have no
 * period at all (a running "pending" total); re-filtering them here client-side would silently
 * disagree with the number the backend itself computed.
 */
function applyPeriod(widgets: Widget[], period: Period): Widget[] {
  if (period === "allTime") return widgets

  return widgets.map((widget) => {
    if (widget.kind !== "table") return widget
    const table = widget as TableWidget
    const key = dateColumnKey(table)
    if (!key) return table
    return { ...table, rows: table.rows.filter((row) => isInPeriod(String(row[key] ?? ""), period)) }
  })
}

/**
 * Statistics — the SAME widget-contribution mechanism as the dashboard (see dashboard.tsx and the
 * backend's contributions/collect-widgets.ts), pulled from a SECOND location ("statistics") a
 * document type may separately opt into. "Dashboard is some visual information [...],
 * statistics is everything ultra-detailed" — the vocabulary is identical (a widget is a widget); only
 * WHICH widgets a type chooses to contribute here differs (e.g. invoice-contributions.ts's detailed
 * "All invoices" table, absent from the dashboard).
 *
 * The one thing this screen adds on top of the dashboard's own WidgetGrid: a period filter, applied
 * entirely client-side (see applyPeriod above) — the "everything, in detail" tables are the one widget
 * kind with individual, dated rows worth narrowing down; a KPI tile already names its own period.
 */
export default function Statistics() {
  const { t } = useTranslation()
  const { data: widgets = [], isLoading } = useStatisticsWidgets()
  const [period, setPeriod] = useState<Period>("allTime")

  usePageHeader(t("sidebar.navigation.stats"))

  const filteredWidgets = useMemo(() => applyPeriod(widgets, period), [widgets, period])

  return (
    <div className="page-content space-y-5">
      {!isLoading && widgets.length > 0 && (
        <FilterChipGroup label={t("widgets.period.ariaLabel")} dataCy="statistics-period-filters">
          {PERIODS.map((value) => (
            <FilterChip
              key={value}
              label={t(`widgets.period.${value}`)}
              active={period === value}
              onClick={() => setPeriod(value)}
              dataCy={`statistics-period-${value}`}
            />
          ))}
        </FilterChipGroup>
      )}
      <WidgetGrid
        widgets={filteredWidgets}
        isLoading={isLoading}
        location="statistics"
        emptyDataCy="statistics-empty"
      />
    </div>
  )
}
