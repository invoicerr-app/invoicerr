import { fromCalendarDate } from "./calendar-date"
import { interfaceLocale } from "./interface-locale"

/** A bare "YYYY-MM-DD" has no time zone: `new Date` would read it as UTC midnight and show the day
 *  before to everyone west of Greenwich, so it is rebuilt at local midnight. */
function toDisplayDate(value: string | number | Date): Date {
  const bare = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  return (bare && fromCalendarDate(value)) || new Date(value)
}

/** `7 Nov 2026` in the interface language: the one short date format the settings screens share. */
export function formatShortDate(value: string | number | Date, locale: string = interfaceLocale()): string {
  return toDisplayDate(value).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" })
}

/** A calendar date in the interface language's own numeric order (`11/7/2026`, `07/11/2026`). */
export function formatDate(value: string | number | Date, locale: string = interfaceLocale()): string {
  return toDisplayDate(value).toLocaleDateString(locale)
}

/** A calendar day the server stores as a timestamp (UTC midnight): payment, time entry, bank line,
 *  rate, schedule and retention dates. The day is read off the value, never shifted by the zone. */
export function formatCalendarDate(value: string | Date, locale: string = interfaceLocale()): string {
  const day = typeof value === "string" ? value : value.toISOString()
  return formatDate(fromCalendarDate(day) ?? value, locale)
}

/** A date and time in the interface language, for timestamps (an acceptance, a log entry, a link). */
export function formatDateTime(value: string | number | Date, locale: string = interfaceLocale()): string {
  return new Date(value).toLocaleString(locale)
}
