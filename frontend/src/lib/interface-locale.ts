import i18n from "i18next"

/**
 * The BCP 47 locale every number and date on screen is formatted in: the interface language, keeping
 * the detected region when it belongs to that language (`fr-CH` stays `fr-CH`, so Swiss grouping
 * applies), and dropping it when the UI fell back to another language (a `ja` browser reading the
 * English UI gets English figures, not Japanese ones next to English words).
 */
export function interfaceLocale(): string {
  const resolved = i18n.resolvedLanguage || "en"
  const detected = canonical(i18n.language)
  const base = (tag: string) => tag.split("-")[0].toLowerCase()
  return detected && base(detected) === base(resolved) ? detected : resolved
}

function canonical(tag: string | undefined): string | null {
  if (!tag) return null
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? null
  } catch {
    return null
  }
}
