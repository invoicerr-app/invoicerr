/** The statutory wording a country prescribes for an invoice mention, per tax situation. A situation
 *  with no entry for a country falls back to the engine's generic mention. */
export const LOCALIZABLE_SITUATIONS = ['reverseCharge', 'intraComm', 'exportGoods', 'franchise'] as const;

export type LocalizableSituation = (typeof LOCALIZABLE_SITUATIONS)[number];

export interface LocalizedMentionFact {
  code: string;
  text: string;
  /** The statute reference and the quoted wording this entry is read from. */
  source: string;
}

/** A country whose law forbids wording the situation at all: nothing is printed. */
export interface OmittedMentionFact {
  omit: true;
  /** The statute that forbids it, quoted. */
  source: string;
}

export type LocalizedMentionEntry = LocalizedMentionFact | OmittedMentionFact;

export interface CountryLocalizedMentionsFile {
  countryCode: string;
  situations: Partial<Record<LocalizableSituation, LocalizedMentionEntry>>;
}

class InvalidLocalizedMentionError extends Error {}

export function assertValidLocalizedMentions(file: CountryLocalizedMentionsFile, context: string): void {
  for (const [situation, fact] of Object.entries(file.situations ?? {})) {
    if (!(LOCALIZABLE_SITUATIONS as readonly string[]).includes(situation)) {
      throw new InvalidLocalizedMentionError(
        `${context}: unknown situation "${situation}", expected one of ${LOCALIZABLE_SITUATIONS.join(', ')}.`,
      );
    }
    const omitted = !!fact && 'omit' in fact;
    // Only the small business exemption: the other situations print a mention the invoice needs.
    if (omitted && (situation !== 'franchise' || fact.omit !== true || 'code' in fact || 'text' in fact)) {
      throw new InvalidLocalizedMentionError(
        `${context}: only "franchise" may declare "omit": true, without "code" or "text".`,
      );
    }
    const required = omitted ? (['source'] as const) : (['code', 'text', 'source'] as const);
    for (const field of required) {
      const value = (fact as unknown as Record<string, unknown> | undefined)?.[field];
      if (typeof value !== 'string' || !value.trim()) {
        throw new InvalidLocalizedMentionError(`${context}: "${situation}" needs a non-empty "${field}".`);
      }
    }
  }
}
