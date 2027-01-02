import { localizedMention } from './tax-engine';
import {
  assertValidLocalizedMentions,
  LOCALIZABLE_SITUATIONS,
  LocalizableSituation,
} from './localized-mentions';
import { ALL_COMPOSED_COUNTRY_FILES } from '../countries/data/all';

const GENERIC: Record<LocalizableSituation, { code: string; text: string }> = {
  reverseCharge: {
    code: 'REVERSE_CHARGE',
    text: 'Autoliquidation / Reverse charge \u2014 Art. 196 Directive 2006/112/EC',
  },
  intraComm: {
    code: 'INTRA_COMMUNITY',
    text: 'Intra-Community supply \u2014 Art. 138 Directive 2006/112/EC',
  },
  exportGoods: { code: 'EXPORT', text: 'Export \u2014 zero-rated, Art. 146 Directive 2006/112/EC' },
  franchise: { code: 'FRANCHISE', text: 'VAT exempt \u2014 small business scheme' },
};

// The per-(situation, country) overrides exactly as `tax-engine.ts` held them before they moved into
// each country's data file. The GB entries were never in that table: gb.json declares them.
const LEGACY_OVERRIDES: Partial<
  Record<LocalizableSituation, Record<string, { code: string; text: string } | { omit: true }>>
> = {
  franchise: {
    BE: {
      code: 'BE_FRANCHISE',
      text: 'Régime particulier de la franchise de taxe / Bijzondere vrijstellingsregeling van belasting',
    },
    CH: { omit: true },
    GB: { code: 'GB_NOT_VAT_REGISTERED', text: 'Not registered for VAT' },
    FR: { code: 'FR_293B', text: 'TVA non applicable, art. 293 B du CGI' },
    NL: { code: 'NL_KOR', text: 'Vrijgesteld: kleineondernemersregeling toegepast' },
    PT: { code: 'PT_REGIME_ISENCAO', text: 'IVA - regime de isenção' },
    DE: { code: 'DE_KLEINUNTERNEHMER', text: 'Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG' },
    PL: {
      code: 'PL_ZWOLNIENIE_ART_113',
      text: 'Zwolnienie od podatku na podstawie art. 113 ust. 1 i 9 ustawy o VAT',
    },
  },
  reverseCharge: {
    BE: { code: 'BE_AUTOLIQUIDATION', text: 'Autoliquidation / Btw verlegd' },
    GB: { code: 'VATEX-EU-AE', text: 'Reverse charge' },
    PT: { code: 'PT_IVA_AUTOLIQUIDACAO', text: 'IVA - autoliquidação' },
    IT: { code: 'IT_INVERSIONE_CONTABILE', text: 'inversione contabile' },
    PL: { code: 'PL_ODWROTNE_OBCIAZENIE', text: 'odwrotne obciążenie' },
    DE: { code: 'DE_STEUERSCHULDNERSCHAFT', text: 'Steuerschuldnerschaft des Leistungsempfängers' },
    NL: { code: 'VATEX-EU-AE', text: 'btw verlegd' },
    CH: {
      code: 'CH_BEZUGSTEUER',
      text: 'Bezugsteuer: steuerpflichtig ist der Empfänger (Art. 45 Abs. 1 Bst. e MWSTG) / Impôt sur les acquisitions dû par le destinataire (art. 45 al. 1 let. e LTVA)',
    },
  },
  exportGoods: {
    CH: {
      code: 'CH_VON_DER_STEUER_BEFREIT_EXPORT',
      text: "Von der Steuer befreit (Art. 23 Abs. 2 MWSTG) / Exonéré de l'impôt (art. 23 al. 2 LTVA)",
    },
    GB: { code: 'GB_ZERO_RATED_EXPORT', text: 'Export of goods: zero-rated, VAT Act 1994 section 30' },
    IT: { code: 'IT_OPERAZIONE_NON_IMPONIBILE_EXPORT', text: 'operazione non imponibile' },
  },
  intraComm: {
    IT: { code: 'IT_OPERAZIONE_NON_IMPONIBILE_ICS', text: 'operazione non imponibile' },
  },
};

function legacyResolve(situation: LocalizableSituation, countryCode: string) {
  const override = LEGACY_OVERRIDES[situation]?.[countryCode.toUpperCase()];
  if (!override) return GENERIC[situation];
  return 'omit' in override ? undefined : override;
}

const COUNTRIES = ['FR', 'PT', 'IT', 'PL', 'DE', 'DZ', 'US', 'GB', 'NL', 'ES', 'BE', 'CH', 'XX', ''];

describe('localizedMention: country data resolves exactly what the former in-code table did', () => {
  for (const situation of LOCALIZABLE_SITUATIONS) {
    it(`${situation}: identical code and text for every country, upper and lower case`, () => {
      for (const country of COUNTRIES) {
        for (const input of [country, country.toLowerCase()]) {
          expect(localizedMention(situation, input)).toEqual(legacyResolve(situation, input));
        }
      }
    });
  }

  it('the data declares exactly the legacy overrides, no more and no fewer', () => {
    const declared: Record<string, Record<string, { code: string; text: string } | { omit: true }>> = {};
    for (const file of ALL_COMPOSED_COUNTRY_FILES) {
      for (const [situation, fact] of Object.entries(file.localizedMentions?.situations ?? {})) {
        declared[situation] ??= {};
        declared[situation][file.countryCode] =
          'omit' in fact ? { omit: fact.omit } : { code: fact.code, text: fact.text };
      }
    }
    expect(declared).toEqual(LEGACY_OVERRIDES);
  });

  it('every entry quotes its source', () => {
    for (const file of ALL_COMPOSED_COUNTRY_FILES) {
      for (const fact of Object.values(file.localizedMentions?.situations ?? {})) {
        expect(fact.source.length).toBeGreaterThan(10);
      }
    }
  });
});

describe('assertValidLocalizedMentions: a situation printed as nothing', () => {
  const file = (situations: object) => ({ countryCode: 'XX', situations }) as never;
  const source = 'A statute that forbids the wording.';

  it('accepts it for the small business exemption', () => {
    expect(() =>
      assertValidLocalizedMentions(file({ franchise: { omit: true, source } }), 'test'),
    ).not.toThrow();
  });

  it.each([
    ['another situation', { exportGoods: { omit: true, source } }],
    ['a wording beside it', { franchise: { omit: true, text: 'x', source } }],
    ['no source', { franchise: { omit: true } }],
  ])('refuses %s', (_case, situations) => {
    expect(() => assertValidLocalizedMentions(file(situations), 'test')).toThrow();
  });
});
