import type { TFunction } from "i18next"

/** A cashed-revenue period key (`2026-08` or `2026-Q3`) as a heading in the given locale. */
export function periodLabel(key: string, locale: string, t: TFunction): string {
  const [year, part] = key.split("-")
  if (part.startsWith("Q")) {
    return t("settings.cashedRevenue.periods.quarter", { quarter: part.slice(1), year })
  }
  const label = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(Number(year), Number(part) - 1, 1)),
  )
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1)
}
