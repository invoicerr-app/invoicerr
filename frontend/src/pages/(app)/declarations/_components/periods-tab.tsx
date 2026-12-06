import { CalendarCheck } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  type PeriodDeclarationEntry,
  type PeriodStatus,
  useExportPeriodDeclaration,
  useMarkPeriodFiled,
  usePeriodDeclarations,
} from "@/hooks/queries/use-declarations"
import { downloadBlob } from "@/lib/download"

const STATUS_APPEARANCE: Record<
  PeriodStatus,
  { labelKey: string; variant: "success" | "destructive" | "warning" | "secondary" }
> = {
  due: { labelKey: "declarations.periods.status.due", variant: "secondary" },
  overdue: { labelKey: "declarations.periods.status.overdue", variant: "destructive" },
  exported: { labelKey: "declarations.periods.status.exported", variant: "warning" },
  changed: { labelKey: "declarations.periods.status.changed", variant: "warning" },
  filed: { labelKey: "declarations.periods.status.filed", variant: "success" },
}

export default function PeriodsTab() {
  const { t } = useTranslation()
  const { data, isLoading } = usePeriodDeclarations()
  const exportPeriod = useExportPeriodDeclaration()
  const markFiled = useMarkPeriodFiled()
  const periods = data ?? []

  function handleExport(period: PeriodDeclarationEntry) {
    exportPeriod.mutate(
      { obligationId: period.obligationId, periodKey: period.periodKey },
      {
        onSuccess: ({ blob, filename }) => {
          downloadBlob(blob, filename)
          toast.success(t("declarations.periods.messages.exported"))
        },
        onError: (error) => toast.error(error.message),
      },
    )
  }

  function handleMarkFiled(period: PeriodDeclarationEntry) {
    markFiled.mutate(
      { obligationId: period.obligationId, periodKey: period.periodKey },
      {
        onSuccess: () => toast.success(t("declarations.periods.messages.filed")),
        onError: (error) => toast.error(error.message),
      },
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sheet" data-cy="declarations-periods">
      {isLoading ? (
        <div className="space-y-2 p-6" data-cy="declarations-periods-loading">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : periods.length === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          title={t("declarations.periods.empty")}
          data-cy="declarations-periods-empty"
        />
      ) : (
        <Table data-cy="declarations-periods-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t("declarations.periods.table.period")}</TableHead>
              <TableHead>{t("declarations.periods.table.authority")}</TableHead>
              <TableHead>{t("declarations.periods.table.documents")}</TableHead>
              <TableHead>{t("declarations.periods.table.due")}</TableHead>
              <TableHead>{t("declarations.periods.table.status")}</TableHead>
              <TableHead>{t("declarations.periods.table.version")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {periods.map((period) => {
              const rowKey = `${period.obligationId}:${period.periodKey}`
              return (
                <TableRow key={rowKey} data-cy={`declarations-period-row-${rowKey}`}>
                  <TableCell className="tabular-nums">{period.periodKey}</TableCell>
                  <TableCell>{period.authorityName ?? period.obligationId}</TableCell>
                  <TableCell>
                    {period.documentCount}
                    {period.undetermined.length > 0 && (
                      <ul
                        className="mt-1 text-xs text-destructive"
                        data-cy="declarations-period-undetermined"
                      >
                        {period.undetermined.map((doc) => (
                          <li key={doc.documentId}>
                            {doc.label}: {doc.reason}
                          </li>
                        ))}
                      </ul>
                    )}
                  </TableCell>
                  <TableCell className="tabular-nums">{period.dueDate}</TableCell>
                  <TableCell>
                    <Badge
                      variant={STATUS_APPEARANCE[period.status].variant}
                      data-cy="declarations-period-status"
                    >
                      {t(STATUS_APPEARANCE[period.status].labelKey)}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{period.version ?? "-"}</TableCell>
                  <TableCell className="space-x-2 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      loading={exportPeriod.isPending}
                      onClick={() => handleExport(period)}
                      data-cy="declarations-period-export"
                    >
                      {period.version === null
                        ? t("declarations.periods.actions.export")
                        : t("declarations.periods.actions.exportAgain")}
                    </Button>
                    {period.status === "exported" && (
                      <Button
                        size="sm"
                        loading={markFiled.isPending}
                        onClick={() => handleMarkFiled(period)}
                        data-cy="declarations-period-mark-filed"
                      >
                        {t("declarations.periods.actions.markFiled")}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
