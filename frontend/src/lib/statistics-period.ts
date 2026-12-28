export type Period = "thisMonth" | "last3Months" | "last12Months" | "allTime"

export const PERIODS: Period[] = ["thisMonth", "last3Months", "last12Months", "allTime"]

/** How many months before the current one each period reaches back to: the current month counts. */
const MONTHS_BACK = { thisMonth: 0, last3Months: 2, last12Months: 11 }

/** The calendar months (`YYYY-MM`, both ends included) a period covers, or `null` for "allTime".
 *  Months are whole ones, so "this month" means exactly that, not "last 30 days", and nothing dated
 *  after the current month belongs to any bounded period. */
export function periodMonthRange(period: Period, now = new Date()): { from: string; to: string } | null {
  if (period === "allTime") return null
  const month = (offset: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1)).toISOString().slice(0, 7)
  return { from: month(MONTHS_BACK[period]), to: month(0) }
}

/** Whether an ISO date (`YYYY-MM-DD…`) falls within the period. */
export function isInPeriod(isoDate: string, period: Period, now = new Date()): boolean {
  const range = periodMonthRange(period, now)
  if (!range) return true
  const month = isoDate.slice(0, 7)
  return month >= range.from && month <= range.to
}
