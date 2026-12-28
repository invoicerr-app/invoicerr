import type { TableWidget, Widget } from "@/components/widgets/types"
import type { DescriptorTranslator } from "./descriptor-i18n"

// Widget labels of lib/descriptor-i18n.ts (see its header), which re-exports both functions.

/**
 * A contribution widget's own `label` (contributions/widgets.ts, backend) - `widgetId` is the
 * widget's own `id`, which every contribution in this codebase writes as `<typeId>:<suffix>` (see
 * e.g. invoice-contributions.ts's `invoice:pending`), so the type id is recovered by splitting on the
 * FIRST `:` rather than threading a separate typeId parameter through `useDashboardWidgets`/
 * `useStatisticsWidgets` (which only ever see the flat `Widget[]` the backend returns, never grouped
 * by type). A widget id with no `:` at all (never happens for a real contribution, but nothing here
 * assumes it can't) still degrades safely: `typeId` becomes the whole id, no key ever matches, the
 * raw label shows through unchanged - same fallback as every other case in this file.
 */
export function descriptorWidgetLabel(t: DescriptorTranslator, widgetId: string, rawLabel: string): string {
  const typeId = widgetId.split(":")[0]
  // A per-currency widget (`<base id>:EUR`) shares one key, with the code interpolated.
  const [, baseId, currency] = /^(.+):([A-Z]{3})$/.exec(widgetId) ?? []
  // This one id carries two labels backend-side, depending on whether a period was picked.
  const keyId =
    widgetId === "invoice:collected:consolidated" && rawLabel.startsWith("Collected in period")
      ? "invoice:collected-in-period:consolidated"
      : (baseId ?? widgetId)
  const leaf = currency ? "labelPerCurrency" : "label"
  // Widget ids contain ":", i18next's default namespace separator: it has to be off for the lookup.
  return t(`documents.descriptors.${typeId}.widgets.${keyId}.${leaf}`, {
    defaultValue: rawLabel,
    nsSeparator: false,
    currency,
  })
}

/** What `useDashboardWidgets`/`useStatisticsWidgets` call for each widget a contribution returned:
 *  `label` and a table's column headers change. Rows and `points[].label` stay raw, same convention
 *  as the rest of this app's "titles get translated, data does not" split. */
export function translateWidget(t: DescriptorTranslator, widget: Widget): Widget {
  const translated = { ...widget, label: descriptorWidgetLabel(t, widget.id, widget.label) }
  if (translated.kind !== "table") return translated
  const table = translated as TableWidget
  const prefix = `documents.descriptors.${widget.id.split(":")[0]}.widgets.${widget.id}.columns`
  const columns = table.columns.map((column) => ({
    ...column,
    label: t(`${prefix}.${column.key}`, { defaultValue: column.label, nsSeparator: false }),
  }))
  return { ...table, columns }
}
