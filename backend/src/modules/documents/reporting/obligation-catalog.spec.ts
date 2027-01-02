/**
 * The reporting obligation catalog, read as DATA from the shipped country files: no product code
 * names a country. Country codes appear here only as test data.
 */
import { ALL_REPORTING_OBLIGATION_FILES } from './data/all';
import { defaultReportingObligationCatalogV2, ReportingObligationCatalogV2 } from './obligation-catalog';
import {
  CountryReportingObligationFileV2,
  InvalidReportingObligationError,
  ReportingObligation,
} from './obligation-v2';
import { ReportableDocumentType } from './schema';

const DOCUMENT_TYPES: ReportableDocumentType[] = ['invoice', 'credit-note'];
const v2 = defaultReportingObligationCatalogV2;
const ids = (obligations: ReportingObligation[]) => obligations.map((o) => o.id);

describe('ReportingObligationCatalogV2 on the shipped files', () => {
  const countries = ALL_REPORTING_OBLIGATION_FILES.map((f) => f.countryCode);

  // Only DE, FR, IT, NL, PL and PT ship a reporting section; every other country declares nothing.
  it('loads exactly DE, FR, IT, NL, PL and PT, in load order', () => {
    expect(countries).toEqual(['DE', 'FR', 'IT', 'NL', 'PL', 'PT']);
    expect(v2.countries()).toEqual(countries);
  });

  it('PT declares an invoice and a credit note through "pt-at", each with its own legal basis', () => {
    expect(ids(v2.obligationsFor('PT'))).toEqual(['pt-at:invoice', 'pt-at:credit-note']);
    for (const typeId of DOCUMENT_TYPES) {
      const obligation = v2.unscopedProviderObligationFor('PT', typeId);
      expect(obligation && ReportingObligationCatalogV2.providerChannelId(obligation)).toBe('pt-at');
      expect(obligation?.legalBasis.provenance.kind).toBe('legal');
    }
    // Decreto-Lei n.º 198/2012 extends the communication to "documentos retificativos de fatura".
    const creditNote = v2.obligation('PT', 'pt-at:credit-note');
    const provenance = creditNote?.legalBasis.provenance;
    expect(provenance?.kind === 'legal' && provenance.sourceText).toMatch(
      /documentos retificativos de fatura[\s\S]*Identificação do documento retificado/,
    );
    expect(ids(v2.obligationsForProvider('pt-at', 'credit-note'))).toEqual(['pt-at:credit-note']);
  });

  // Every French obligation is either transport-discharged (the accredited platform already carries
  // the data) or scoped (classified per operation), so none may be declared without classifying.
  it('FR has six obligations, five provider ones, and none declarable without classifying', () => {
    expect(ids(v2.obligationsFor('FR'))).toEqual([
      'pdp:invoice:b2b-domestic',
      'fr-pa:invoice:b2c',
      'fr-pa:invoice:payments',
      'fr-pa:invoice:payments-b2b-domestic',
      'fr-pa:invoice:b2b-international',
      'fr-pa:invoice:payments-b2b-international',
    ]);
    expect(ids(v2.providerObligationsFor('FR', 'invoice'))).toEqual([
      'fr-pa:invoice:b2c',
      'fr-pa:invoice:payments',
      'fr-pa:invoice:payments-b2b-domestic',
      'fr-pa:invoice:b2b-international',
      'fr-pa:invoice:payments-b2b-international',
    ]);
    expect(v2.unscopedProviderObligationFor('FR', 'invoice')).toBeUndefined();
    expect(ids(v2.obligationsForProvider('fr-pa', 'invoice'))).toEqual([
      'fr-pa:invoice:b2c',
      'fr-pa:invoice:payments',
      'fr-pa:invoice:payments-b2b-domestic',
      'fr-pa:invoice:b2b-international',
      'fr-pa:invoice:payments-b2b-international',
    ]);
    // A transport id is never a declaration provider.
    expect(v2.obligationsForProvider('pdp', 'invoice')).toEqual([]);
  });

  // The copy is discharged by the delivery when it goes through either SdI transport, and by the
  // copy provider otherwise.
  it('IT has two scoped obligations, discharged by two transports or the transport-copy provider', () => {
    const expected = [
      'transport-copy:invoice:international',
      'transport-copy:invoice:international-individual',
    ];
    expect(ids(v2.obligationsFor('IT'))).toEqual(expected);
    for (const obligation of v2.obligationsFor('IT')) {
      expect(obligation.channels.map((c) => `${c.dischargedBy}:${c.id}`)).toEqual([
        'transport:sdi',
        'transport:sdi-pec',
        'provider:transport-copy',
      ]);
      expect(obligation.legalBasis.provenance.kind).toBe('legal');
    }
    expect(v2.unscopedProviderObligationFor('IT', 'invoice')).toBeUndefined();
    expect(ids(v2.obligationsForProvider('transport-copy', 'invoice'))).toEqual(expected);
    expect(ids(v2.providerObligationsFor('IT', 'credit-note'))).toEqual(expected);
  });

  it('a transport-discharged obligation is never a provider obligation', () => {
    for (const countryCode of countries) {
      for (const typeId of DOCUMENT_TYPES) {
        for (const obligation of v2.providerObligationsFor(countryCode, typeId)) {
          expect(obligation.channels.some((c) => c.dischargedBy === 'provider')).toBe(true);
        }
      }
    }
  });

  it('a country with no section, an absent code or a lower-cased code never crashes', () => {
    expect(v2.obligationsFor('pt')).toEqual(v2.obligationsFor('PT'));
    for (const countryCode of ['HU', 'GR', 'ZZ']) {
      expect(v2.obligationsFor(countryCode)).toEqual([]);
      expect(v2.unscopedProviderObligationFor(countryCode, 'invoice')).toBeUndefined();
    }
    expect(v2.obligationsFor(undefined)).toEqual([]);
    expect(v2.providerObligationsFor(undefined, 'invoice')).toEqual([]);
    expect(v2.unscopedProviderObligationFor('', 'invoice')).toBeUndefined();
    expect(v2.obligationsForProvider('no-such-provider', 'invoice')).toEqual([]);
  });

  it('obligation(country, id) finds each obligation by its id, and nothing for an unknown id', () => {
    for (const countryCode of countries) {
      for (const obligation of v2.obligationsFor(countryCode)) {
        expect(v2.obligation(countryCode, obligation.id)).toBe(obligation);
      }
      expect(v2.obligation(countryCode, 'no-such-id')).toBeUndefined();
    }
  });
});

describe('ReportingObligationCatalogV2: sources', () => {
  const provenance = { kind: 'unverified' as const, resolutionNote: 'test fixture' };
  const v2File: CountryReportingObligationFileV2 = {
    countryCode: 'ZZ',
    obligations: [
      {
        id: 'zz-summary',
        authority: { countryCode: 'ZZ' },
        kind: 'summary',
        trigger: 'period-end',
        scope: { documentTypes: ['invoice', 'credit-note'] },
        legalBasis: { provenance },
        timing: { period: 'quarter' },
        channels: [
          { dischargedBy: 'export', id: 'zz-file', unit: 'period' },
          { dischargedBy: 'provider', id: 'zz-api', unit: 'period' },
        ],
      },
    ],
  };

  it('accepts a section as it is, after validating it', () => {
    const catalog = new ReportingObligationCatalogV2([v2File]);
    expect(catalog.countries()).toEqual(['ZZ']);
    expect(ids(catalog.providerObligationsFor('ZZ', 'credit-note'))).toEqual(['zz-summary']);
    expect(ids(catalog.obligationsForProvider('zz-api', 'invoice'))).toEqual(['zz-summary']);
    expect(catalog.obligationsForProvider('zz-file', 'invoice')).toEqual([]);
    expect(catalog.unscopedProviderObligationFor('ZZ', 'invoice')?.id).toBe('zz-summary');
  });

  it('refuses an invalid section at load', () => {
    const broken = { ...v2File, obligations: [{ ...v2File.obligations[0], channels: [] }] };
    expect(() => new ReportingObligationCatalogV2([broken])).toThrow(InvalidReportingObligationError);
  });

  it('refuses a section written as legacy facts', () => {
    const legacy = { countryCode: 'YY', facts: [] } as unknown as CountryReportingObligationFileV2;
    expect(() => new ReportingObligationCatalogV2([legacy])).toThrow(/no "obligations" array/);
  });

  it('refuses two sections for the same country', () => {
    expect(() => new ReportingObligationCatalogV2([v2File, { ...v2File, countryCode: 'ZZ' }])).toThrow(
      /country "ZZ" has more than one reporting section/,
    );
  });
});
