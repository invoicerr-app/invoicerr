import { fromMinor, toMinor } from "@/lib/money"
import type { TimeEntry } from "@/types"

/** A time entry's duration in hours, unrounded: callers that display it format it themselves. */
export function entryHours(entry: TimeEntry): number {
  return entry.durationMinutes / 60
}

/** What the invoice line for this entry will be worth, in `currency` (0 without a rate). Same steps as
 *  the backend's `generate-invoice-lines.ts`: hours to a hundredth first, then the line to the cent. */
export function entryAmount(entry: TimeEntry, currency: string): number {
  const hours = Math.round(entryHours(entry) * 100) / 100
  const rateMinor = toMinor(entry.effectiveHourlyRate ?? 0, currency)
  return fromMinor(Math.round(Number((rateMinor * hours).toPrecision(15))), currency)
}
