import { type FreeRateField, parseFreeRate } from "../free-rate"

type Option = { value: string; label: string }

/**
 * Names a value stored as a legacy bare rate ("20"), which `options` no longer lists: without it the
 * trigger renders blank. The label is the current one (`options[i]`, same order as `legacyOptions`).
 */
export function legacyOptionLabels(field: FreeRateField): Option[] {
  const legacyOptions = field.legacyOptions ?? []
  const options = field.options ?? []
  return legacyOptions
    .map((legacy, index) => (options[index] ? { value: legacy.value, label: options[index].label } : null))
    .filter((option): option is Option => option !== null)
}

/** Names a stored currency code that is no longer offered, so a select does not render blank. */
function withStoredCode(options: Option[], value: unknown): Option[] {
  if (typeof value !== "string" || !value || options.some((option) => option.value === value)) return options
  return [...options, { value, label: value }]
}

/**
 * The labels a stored value can be named by. On a rate field, a bare rate the list does not offer reads
 * as a percentage, and so does "0": several regimes share it and the value names none of them.
 */
export function selectLabelOptions(field: FreeRateField, value: unknown): Option[] {
  if (field.isCurrency) return withStoredCode(field.options ?? [], value)
  if (!field.legacyOptions?.length) return field.options ?? []
  const labels = [...(field.options ?? []), ...legacyOptionLabels(field).filter(({ value }) => value !== "0")]
  if (typeof value !== "string" || parseFreeRate(value) !== value) return labels
  if (labels.some((option) => option.value === value)) return labels
  return [...labels, { value, label: `${value}%` }]
}

/** The entries listed for what is typed; on a free rate field, an unlisted rate is offered last. */
export function filterSelectOptions(field: FreeRateField, search: string): Option[] {
  const options = field.options ?? []
  if (!search) return options
  const needle = search.toLowerCase()
  const rate = field.allowFreeRate ? parseFreeRate(search) : null
  // A listed rate typed another way ("20,0") finds its catalog entry.
  const matches = options.filter(
    (option, index) =>
      option.label.toLowerCase().includes(needle) ||
      option.value.toLowerCase().includes(needle) ||
      (rate !== null && field.legacyOptions?.[index]?.value === rate),
  )
  if (rate === null || field.legacyOptions?.some((legacy) => legacy.value === rate)) return matches
  return [...matches, { value: rate, label: `${rate}%` }]
}
