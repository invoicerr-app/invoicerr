/**
 * The company's document locale (`Company.documentLocale`): the BCP 47 tag a PDF writes its amounts
 * and dates in. A missing locale is a valid state and means the plain, locale-free rendering.
 */
export class InvalidDocumentLocaleError extends Error {}

/** `undefined` leaves the stored value untouched, null or blank clears it, anything else must be a
 *  well-formed BCP 47 tag with a region (`en-US`), returned in its canonical case. */
export function normalizeDocumentLocale(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value.trim() === '') return null;
  let canonical: string | undefined;
  try {
    [canonical] = Intl.getCanonicalLocales(value.trim());
  } catch {
    canonical = undefined;
  }
  if (!canonical || !/^[a-z]{2,3}(-[A-Za-z]{4})?-([A-Z]{2}|\d{3})$/.test(canonical)) {
    throw new InvalidDocumentLocaleError(
      `documentLocale must be a language and region tag such as "en-US" (or empty), not "${value}".`,
    );
  }
  return canonical;
}

/**
 * A stored calendar date (`YYYY-MM-DD`, or anything starting with it) written the way `locale`
 * writes a numeric date (`2026-12-10` in "en-US" -> `12/10/2026`). Without a locale the date stays
 * `YYYY-MM-DD`, with any time part dropped (recurrences used to store full ISO timestamps). A value
 * that is not such a date is returned as given. The date is read as a calendar date, never
 * shifted by a time zone.
 */
export function formatDocumentDate(value: string, locale?: string | null): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(match[3])) return value;
  if (!locale) return value.slice(0, 10);
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}
