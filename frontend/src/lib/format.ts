import { interfaceLocale } from "./interface-locale"

/** `7 Nov 2026` in the interface language: the one short date format the settings screens share. */
export function formatShortDate(value: string | number | Date, locale: string = interfaceLocale()): string {
  return new Date(value).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" })
}

/** A calendar date in the interface language's own numeric order (`11/7/2026`, `07/11/2026`). */
export function formatDate(value: string | number | Date, locale: string = interfaceLocale()): string {
  return new Date(value).toLocaleDateString(locale)
}

/** A date and time in the interface language, for timestamps (an acceptance, a log entry, a link). */
export function formatDateTime(value: string | number | Date, locale: string = interfaceLocale()): string {
  return new Date(value).toLocaleString(locale)
}
