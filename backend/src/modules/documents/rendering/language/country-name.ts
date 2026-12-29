import { guessCountryCode } from '@/utils/country-name-to-iso';

import { RenderLanguage } from './supported-languages';

/** The party's country name in `language`, or the text on file when it names no known country. */
export function countryNameIn(
  language: RenderLanguage,
  party: { country?: string | null; countryCode?: string | null },
): string | null | undefined {
  const code = party.countryCode?.trim() || guessCountryCode(party.country);
  if (!code) return party.country;
  try {
    return new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }).of(code) ?? party.country;
  } catch {
    // `of` throws on a code that is not shaped like a region code.
    return party.country;
  }
}
