import { describe, expect, it } from 'vitest';

import { validateXsd } from '../../formats/vendored/validate-xsd';
import { ALL_REPORTING_OBLIGATION_FILES } from '../data/all';
import { classifyObligation, DeclarationOperation } from '../classify';
import { ReportingObligation } from '../obligation-v2';
import { AggregationDocument, aggregatePeriod } from './aggregate';
import { PeriodExportInput, PeriodExportRefusedError } from './export-format';
import { PL_VAT_UE_5_FORMAT_ID, plVatUe5Format } from './pl-vat-ue-5-format';
import { defaultPeriodExportFormats } from './period-export-formats';

const SCHEMA = 'pl-vat-ue/schemat.xsd';
const file = ALL_REPORTING_OBLIGATION_FILES.find((candidate) => candidate.countryCode === 'PL');
const obligation: ReportingObligation = (() => {
  const found = file?.obligations.find((candidate) => candidate.id === 'pl-vat-ue:summary');
  if (!found) throw new Error('The Polish reporting file has no VAT-UE obligation.');
  return found;
})();
const aggregation = obligation.aggregation!;

function line(nature: 'goods' | 'service', netMinor: number) {
  return { nature, netMinor, vatMinor: 0, grossMinor: netMinor };
}

function invoice(
  id: string,
  buyerCountryCode: string,
  buyerVatId: string,
  lines: AggregationDocument['lines'],
  taxablePlnMinor: number,
  sign: 1 | -1 = 1,
): AggregationDocument {
  return {
    documentId: id,
    label: id,
    sign,
    currency: 'EUR',
    buyerCountryCode,
    buyerVatId,
    lines,
    frozenConversion: { currency: 'PLN', taxableMinor: taxablePlnMinor, vatMinor: 0 },
  };
}

const documents = [
  invoice('inv-1', 'DE', 'DE123456789', [line('goods', 100000)], 432567),
  invoice('inv-2', 'DE', 'DE 123456789', [line('service', 20000)], 86550),
  invoice('inv-3', 'FR', 'FR12345678901', [line('goods', 1000), line('service', 3000)], 20000),
  invoice('inv-4', 'GR', 'EL123456789', [line('service', 10000)], 40000),
];

function inputFor(overrides: Partial<PeriodExportInput> = {}, docs = documents): PeriodExportInput {
  return {
    obligationId: obligation.id,
    channelId: PL_VAT_UE_5_FORMAT_ID,
    period: { kind: 'month', key: '2026-03', start: '2026-03-01', end: '2026-03-31' },
    version: 1,
    aggregation,
    rows: aggregatePeriod(aggregation, { documents: docs, undetermined: [] }).rows,
    company: { name: 'Acme Sp. z o.o.', legalId: '526-104-08-28', profile: { taxOfficeCode: '0202' } },
    ...overrides,
  };
}

const EXPECTED =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<Deklaracja xmlns="http://crd.gov.pl/wzor/2020/07/03/9690/" xmlns:etd="http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2020/03/11/eD/DefinicjeTypy/">\n' +
  '  <Naglowek>\n' +
  '    <KodFormularza kodSystemowy="VAT-UE (5)" wersjaSchemy="1-0E">VAT-UE</KodFormularza>\n' +
  '    <WariantFormularza>5</WariantFormularza>\n' +
  '    <Rok>2026</Rok>\n' +
  '    <Miesiac>3</Miesiac>\n' +
  '    <CelZlozenia>1</CelZlozenia>\n' +
  '    <KodUrzedu>0202</KodUrzedu>\n' +
  '  </Naglowek>\n' +
  '  <Podmiot1 rola="Podatnik">\n' +
  '    <etd:OsobaNiefizyczna>\n' +
  '      <etd:NIP>5261040828</etd:NIP>\n' +
  '      <etd:PelnaNazwa>Acme Sp. z o.o.</etd:PelnaNazwa>\n' +
  '    </etd:OsobaNiefizyczna>\n' +
  '  </Podmiot1>\n' +
  '  <PozycjeSzczegolowe>\n' +
  '    <Grupa1>\n' +
  '      <P_Da>DE</P_Da>\n' +
  '      <P_Db>123456789</P_Db>\n' +
  '      <P_Dc>4326</P_Dc>\n' +
  '      <P_Dd>1</P_Dd>\n' +
  '    </Grupa1>\n' +
  '    <Grupa1>\n' +
  '      <P_Da>FR</P_Da>\n' +
  '      <P_Db>12345678901</P_Db>\n' +
  '      <P_Dc>50</P_Dc>\n' +
  '      <P_Dd>1</P_Dd>\n' +
  '    </Grupa1>\n' +
  '    <Grupa3>\n' +
  '      <P_Ua>DE</P_Ua>\n' +
  '      <P_Ub>123456789</P_Ub>\n' +
  '      <P_Uc>866</P_Uc>\n' +
  '    </Grupa3>\n' +
  '    <Grupa3>\n' +
  '      <P_Ua>EL</P_Ua>\n' +
  '      <P_Ub>123456789</P_Ub>\n' +
  '      <P_Uc>400</P_Uc>\n' +
  '    </Grupa3>\n' +
  '    <Grupa3>\n' +
  '      <P_Ua>FR</P_Ua>\n' +
  '      <P_Ub>12345678901</P_Ub>\n' +
  '      <P_Uc>150</P_Uc>\n' +
  '    </Grupa3>\n' +
  '  </PozycjeSzczegolowe>\n' +
  '  <Pouczenie>1</Pouczenie>\n' +
  '</Deklaracja>\n';

describe('pl-vat-ue-5-xml period export format', () => {
  it('is registered under the channel id the obligation names', () => {
    expect(defaultPeriodExportFormats.get(PL_VAT_UE_5_FORMAT_ID)).toBe(plVatUe5Format);
    expect(obligation.channels.map((channel) => channel.id)).toContain(PL_VAT_UE_5_FORMAT_ID);
  });

  it('writes goods in part C and services in part E, per buyer, byte for byte', () => {
    const built = plVatUe5Format.build(inputFor());
    expect(built.content).toBe(EXPECTED);
    expect(built.filename).toBe('pl-vat-ue-summary-2026-03-v1.xml');
    expect(built.mimeType).toBe('application/xml; charset=utf-8');
  });

  it('is valid against the official schema', async () => {
    const result = await validateXsd(plVatUe5Format.build(inputFor()).content, SCHEMA);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('is valid with a goods-only month and a negative total from a credit note', async () => {
    const credit = invoice('cn-1', 'DE', 'DE123456789', [line('goods', 5000)], 100000, -1);
    const built = plVatUe5Format.build(inputFor({}, [documents[0], credit, documents[2]]));
    expect(built.content).toContain('<P_Dc>3326</P_Dc>');
    expect((await validateXsd(built.content, SCHEMA)).valid).toBe(true);
  });

  it('escapes the company name', () => {
    const built = plVatUe5Format.build(
      inputFor({
        company: { name: 'A & B <Co>', legalId: '5261040828', profile: { taxOfficeCode: '0202' } },
      }),
    );
    expect(built.content).toContain('<etd:PelnaNazwa>A &amp; B &lt;Co&gt;</etd:PelnaNazwa>');
  });

  it('drops a buyer whose month nets to zero, and refuses when nothing is left', () => {
    const credit = invoice('cn-1', 'DE', 'DE123456789', [line('goods', 100000)], 432567, -1);
    const onlyZero = inputFor({}, [documents[0], credit]);
    expect(() => plVatUe5Format.build(onlyZero)).toThrow(/nets to zero/);
    const built = plVatUe5Format.build(inputFor({}, [documents[0], credit, documents[3]]));
    expect(built.content).not.toContain('<Grupa1>');
    expect(built.content).toContain('<P_Ua>EL</P_Ua>');
  });

  describe('refusals', () => {
    const refused = (input: PeriodExportInput, message: RegExp) => {
      expect(() => plVatUe5Format.build(input)).toThrow(PeriodExportRefusedError);
      expect(() => plVatUe5Format.build(input)).toThrow(message);
    };

    it('refuses a company without a valid NIP', () => {
      refused(inputFor({ company: { name: 'A', profile: { taxOfficeCode: '0202' } } }), /NIP/);
      refused(inputFor({ company: { name: 'A', legalId: '12', profile: { taxOfficeCode: '0202' } } }), /NIP/);
    });

    it('refuses a company without a tax office', () => {
      refused(inputFor({ company: { name: 'A', legalId: '5261040828', profile: {} } }), /tax office/);
    });

    it('refuses a buyer VAT number the statement cannot carry', () => {
      const wide = invoice('inv-9', 'DE', 'DE1234567890123', [line('goods', 1000)], 1000);
      refused(inputFor({}, [wide]), /1234567890123/);
    });

    it('refuses an obligation that does not group the way the statement needs', () => {
      refused(
        inputFor({ aggregation: { ...aggregation, groupBy: ['buyerCountryCode', 'buyerVatId'] } }),
        /supplyKind/,
      );
      refused(
        inputFor({ aggregation: { ...aggregation, rounding: { to: 'minor', method: 'down' } } }),
        /whole zloty/,
      );
    });
  });
});

describe('the Polish VAT-UE obligation on the real country file', () => {
  function operation(overrides: Partial<DeclarationOperation> = {}): DeclarationOperation {
    return {
      kind: 'invoice',
      sellerCountryCode: 'PL',
      buyerType: 'COMPANY',
      buyerCountryCode: 'DE',
      documentIssueDate: '2026-03-10',
      companyProfile: { vatUeRegistration: 'REGISTERED' },
      vatOnCollection: true,
      ...overrides,
    };
  }

  it('is a monthly summary discharged by export, with its legal basis and due day', () => {
    expect(obligation.kind).toBe('summary');
    expect(obligation.trigger).toBe('period-end');
    expect(obligation.timing).toEqual({ period: 'month' });
    expect(obligation.channels).toEqual([
      { dischargedBy: 'export', id: PL_VAT_UE_5_FORMAT_ID, unit: 'period' },
    ]);
    expect(obligation.legalBasis.provenance.kind).toBe('legal');
    expect(aggregation.due).toEqual({ monthsAfterPeriodEnd: 1, dayOfMonth: 25 });
  });

  it('depends on the VAT UE registration alone, so a VAT-exempt company registered for it is covered', () => {
    expect(classifyObligation(obligation, operation({ vatOnCollection: false })).status).toBe('in');
    expect(
      classifyObligation(obligation, operation({ companyProfile: { vatUeRegistration: 'NOT_REGISTERED' } }))
        .status,
    ).toBe('out');
  });

  it('asks for the registration when the company has not declared it', () => {
    expect(classifyObligation(obligation, operation({ companyProfile: {} })).status).toBe('undetermined');
  });

  it('leaves out private buyers, domestic buyers and buyers outside the EU', () => {
    expect(classifyObligation(obligation, operation({ buyerType: 'INDIVIDUAL' })).status).toBe('out');
    expect(classifyObligation(obligation, operation({ buyerCountryCode: 'PL' })).status).toBe('out');
    expect(classifyObligation(obligation, operation({ buyerCountryCode: 'US' })).status).toBe('out');
  });
});
