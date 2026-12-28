import { Gavel, SearchX } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import {
  DECLARATION_ISSUE_CODES,
  DECLARATION_NOT_REQUIRED_CODE,
} from "@/components/documents/conformity-verdict"
import BetterPagination from "@/components/pagination"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ProseHelp } from "@/components/ui/prose-help"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useDeclarations } from "@/hooks/queries"
import { usePageHeader } from "@/hooks/use-page-header"
import { cn } from "@/lib/utils"
import { formatDateTime } from "@/lib/format"

import PeriodsTab from "./_components/periods-tab"

/**
 * Makes visible what `reporting/report-on-send.ts` already does silently
 * after every "send": which declaration went out, when, with what status, and its error if any. Since
 * two countries ship a declaration provider today: Portugal ("pt-at") and France's accredited
 * platform channel ("fr-pa"). `hasObligation` (from the backend's own `listDeclarations`) is what
 * lets this screen say "no declaration obligation for this country" plainly, rather than showing a
 * permanently empty table that looks like a loading bug.
 *
 * `statusCode`/`reason` are the PLATFORM's own words (pt-at: "ACCEPTED"/"REJECTED"; this codebase's
 * own synthetic "report:blocked"/"report:failed" for a missing credential or an exhausted retry — see
 * `reporting/report-job.ts`) — shown verbatim when this screen has no friendlier label for one, the
 * same convention `document-conformity-section.tsx` already holds for its own per-document timeline.
 */

interface StatusAppearance {
  labelKey: string
  variant: "success" | "destructive" | "warning" | "secondary"
}

/** Each known status code's label key (kept as literal strings so the i18n check sees them) and chip
 *  variant. Theme tokens only (index.css) for the variant: the same success/destructive/warning triad
 *  every other status chip in the app already renders through (the `Badge` tone variants in
 *  components/ui/badge.tsx). */
const STATUS_APPEARANCE: Record<string, StatusAppearance> = {
  ACCEPTED: { labelKey: "declarations.status.accepted", variant: "success" },
  SUBMITTED: { labelKey: "declarations.status.submitted", variant: "success" },
  REJECTED: { labelKey: "declarations.status.rejected", variant: "destructive" },
  [DECLARATION_ISSUE_CODES.blocked]: { labelKey: "declarations.status.blocked", variant: "warning" },
  [DECLARATION_ISSUE_CODES.failed]: { labelKey: "declarations.status.failed", variant: "warning" },
  [DECLARATION_NOT_REQUIRED_CODE]: { labelKey: "declarations.status.notRequired", variant: "secondary" },
}

const ALL_STATUSES_VALUE = "all"

export default function DeclarationsPage() {
  const { t } = useTranslation()
  usePageHeader(t("sidebar.navigation.declarations"))

  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<string | undefined>(undefined)
  const { data, isLoading } = useDeclarations(page, status)

  const declarations = data?.declarations ?? []
  const statusCodes = data?.statusCodes ?? []

  function statusLabel(code: string): string {
    const key = STATUS_APPEARANCE[code]?.labelKey
    return key ? t(key) : code
  }

  // The server writes its reasons in English; this one is fully told by its code.
  function reasonText(code: string, reason: string | null): string | null {
    return code === DECLARATION_NOT_REQUIRED_CODE ? t("declarations.reason.notRequired") : reason
  }

  function handleStatusChange(value: string) {
    setStatus(value === ALL_STATUSES_VALUE ? undefined : value)
    setPage(1)
  }

  // Zero rows can mean three different, non-interchangeable things — never collapsed into one
  // generic "nothing here": a filter that matched nothing (data DOES exist, just not this status), a
  // country with no reporting obligation at all (nothing will EVER show up here), or a country WITH
  // an obligation that simply hasn't produced a declaration yet (a real "so far, so good").
  const emptyMessage = status
    ? t("declarations.emptyState.noResults")
    : !data?.hasObligation
      ? t("declarations.emptyState.noObligation")
      : t("declarations.emptyState.noDeclarations")

  return (
    <div className="page-content space-y-5" data-cy="declarations-page">
      <ProseHelp title={t("declarations.description")} className="text-sm" dataCy="declarations-description">
        {t("declarations.help")}
      </ProseHelp>

      <Tabs defaultValue="events" className="space-y-5">
        <TabsList>
          <TabsTrigger value="events" data-cy="declarations-tab-events">
            {t("declarations.tabs.events")}
          </TabsTrigger>
          <TabsTrigger value="periods" data-cy="declarations-tab-periods">
            {t("declarations.tabs.periods")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="events" className="space-y-5">
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Select value={status ?? ALL_STATUSES_VALUE} onValueChange={handleStatusChange}>
              <SelectTrigger className="w-full sm:w-64" dataCy="declarations-status-filter">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_STATUSES_VALUE} dataCy="declarations-status-option-all">
                  {t("declarations.filters.allStatuses")}
                </SelectItem>
                {statusCodes.map((code) => (
                  <SelectItem key={code} value={code} dataCy={`declarations-status-option-${code}`}>
                    {statusLabel(code)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-hidden rounded-xl border bg-card shadow-sheet">
            {isLoading ? (
              <div className="space-y-2 p-6" data-cy="declarations-loading">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : declarations.length === 0 ? (
              <EmptyState
                icon={status ? SearchX : Gavel}
                title={emptyMessage}
                action={
                  status && (
                    <Button variant="outline" onClick={() => handleStatusChange(ALL_STATUSES_VALUE)}>
                      {t("common.emptyState.clearFilters")}
                    </Button>
                  )
                }
                data-cy={
                  !status && !data?.hasObligation ? "declarations-no-obligation" : "declarations-empty"
                }
              />
            ) : (
              <Table data-cy="declarations-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("declarations.table.document")}</TableHead>
                    <TableHead>{t("declarations.table.country")}</TableHead>
                    <TableHead>{t("declarations.table.provider")}</TableHead>
                    <TableHead>{t("declarations.table.status")}</TableHead>
                    <TableHead>{t("declarations.table.date")}</TableHead>
                    <TableHead>{t("declarations.table.reason")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {declarations.map((declaration) => (
                    <TableRow key={declaration.id} data-cy={`declaration-row-${declaration.id}`}>
                      <TableCell data-cy="declaration-document">
                        {declaration.displayNumber ?? declaration.documentId}
                      </TableCell>
                      <TableCell>{declaration.countryCode ?? "-"}</TableCell>
                      <TableCell className="font-mono text-xs">{declaration.providerId}</TableCell>
                      <TableCell>
                        <Badge
                          variant={STATUS_APPEARANCE[declaration.statusCode]?.variant ?? "secondary"}
                          data-cy="declaration-status-badge"
                        >
                          {statusLabel(declaration.statusCode)}
                        </Badge>
                      </TableCell>
                      <TableCell className="tabular-nums">{formatDateTime(declaration.observedAt)}</TableCell>
                      <TableCell
                        className={cn(
                          "max-w-[280px] truncate",
                          declaration.statusCode === DECLARATION_NOT_REQUIRED_CODE
                            ? "text-muted-foreground"
                            : "text-destructive",
                        )}
                        title={reasonText(declaration.statusCode, declaration.reason) ?? undefined}
                        data-cy="declaration-error"
                      >
                        {reasonText(declaration.statusCode, declaration.reason) ?? "-"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>

          {data && data.pageCount > 1 && (
            <BetterPagination pageCount={data.pageCount} page={page} setPage={setPage} />
          )}
        </TabsContent>
        <TabsContent value="periods">
          <PeriodsTab />
        </TabsContent>
      </Tabs>
    </div>
  )
}
