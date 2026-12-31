/**
 * How many copies a recurrence creates for dates already passed: one per occurrence before or on
 * today, when the first one is in the past. Mirrors the backend's schedules/cadence.ts (UTC calendar
 * days, month ends clamped against the first date's own day).
 */
const MONTH_STEP: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 }
const DAY_MS = 86_400_000

function occurrence(first: Date, cadence: string, index: number): number {
  if (cadence === "weekly") return first.getTime() + index * 7 * DAY_MS
  const month = first.getUTCMonth() + index * MONTH_STEP[cadence]
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), month + 1, 0)).getUTCDate()
  return Date.UTC(first.getUTCFullYear(), month, Math.min(first.getUTCDate(), lastDay))
}

export function countPassedOccurrences(firstDay: unknown, cadence: unknown, now = new Date()): number {
  if (typeof firstDay !== "string" || typeof cadence !== "string") return 0
  if (cadence !== "weekly" && !(cadence in MONTH_STEP)) return 0
  const first = new Date(`${firstDay.slice(0, 10)}T00:00:00.000Z`)
  const today = Date.parse(now.toISOString().slice(0, 10))
  if (!(first.getTime() < today)) return 0
  let count = 0
  while (occurrence(first, cadence, count) <= today) count++
  return count
}
