import { describe, expect, it } from 'vitest';

import { defaultCompanyProfileCatalog } from '../../company-profile/registry';
import { companyProfileValues } from '../../company-profile/profile';
import { classifyObligation, DeclarationOperation } from '../classify';
import { ALL_REPORTING_OBLIGATION_FILES } from '../data/all';
import { ReportingObligation } from '../obligation-v2';
import { aggregatePeriod } from './aggregate';
import {
  ELSTER_ZM_CSV_FORMAT_ID,
  elsterZmCsvFormat,
  ZM_MAX_ROWS,
  ZmNoRowsError,
  ZmRowLimitExceededError,
  ZmRowNotImportableError,
} from './elster-zm-csv-format';
import { PeriodExportInput, PeriodExportRefusedError } from './export-format';
import { defaultPeriodExportFormats } from './period-export-formats';
import { line } from './period-test-fixtures';

const OBLIGATION_ID = 'bzst:zm';

function zmObligation(): ReportingObligation {
  const found = ALL_REPORTING_OBLIGATION_FILES.flatMap((file) => file.obligations).find(
    (obligation) => obligation.id === OBLIGATION_ID,
  );
  if (!found) throw new Error(`No "${OBLIGATION_ID}" obligation is shipped.`);
  return found;
}

function inputFor(rows: PeriodExportInput['rows'], version = 1): PeriodExportInput {
  return {
    obligationId: OBLIGATION_ID,
    channelId: ELSTER_ZM_CSV_FORMAT_ID,
    period: { kind: 'quarter', key: '2026-Q1', start: '2026-01-01', end: '2026-03-31' },
    version,
    aggregation: zmObligation().aggregation!,
    rows,
  };
}

const HEADER = '#v3.0\nLaenderkennzeichen,USt-IdNr.,Betrag(EUR), Art der Leistung\n';

describe('elster-zm-csv-v3 period export format', () => {
  it('writes a quarter of goods, services and a credit note to two buyers byte for byte', () => {
    const { rows } = aggregatePeriod(zmObligation().aggregation!, {
      undetermined: [],
      documents: [
        {
          documentId: 'inv-1',
          label: 'INV-1',
          sign: 1,
          currency: 'EUR',
          buyerVatId: 'AAU12345678',
          lines: [line('goods', 5000)],
        },
        {
          documentId: 'inv-2',
          label: 'INV-2',
          sign: 1,
          currency: 'EUR',
          buyerVatId: 'BB123456789',
          lines: [line('goods', 10050), line('service', 2000)],
        },
        {
          documentId: 'cn-1',
          label: 'CN-1',
          sign: -1,
          currency: 'EUR',
          buyerVatId: 'BB123456789',
          lines: [line('goods', 3000)],
        },
      ],
    });
    const file = elsterZmCsvFormat.build(inputFor(rows));
    expect(file.content).toBe(`${HEADER}AA,U12345678,50,L\nBB,123456789,71,L\nBB,123456789,20,S\n`);
    expect(file.filename).toBe('bzst-zm-2026-Q1-v1.csv');
    expect(file.mimeType).toBe('text/csv; charset=utf-8');
  });

  it('writes a minus sign for a credit note that outweighs the sales of its buyer', () => {
    const file = elsterZmCsvFormat.build(
      inputFor([
        { keys: { buyerVatId: 'AAU12345678', supplyKind: 'goods' }, amountMinor: -4000, documentCount: 1 },
      ]),
    );
    expect(file.content).toBe(`${HEADER}AA,U12345678,-40,L\n`);
  });

  it('is registered under the channel id the obligation names', () => {
    expect(zmObligation().channels.map((channel) => channel.id)).toEqual([ELSTER_ZM_CSV_FORMAT_ID]);
    expect(defaultPeriodExportFormats.get(ELSTER_ZM_CSV_FORMAT_ID)).toBe(elsterZmCsvFormat);
  });

  function rowsOf(count: number): PeriodExportInput['rows'] {
    return Array.from({ length: count }, (_, index) => ({
      keys: { buyerVatId: `AA${String(index).padStart(9, '0')}`, supplyKind: 'goods' },
      amountMinor: 100,
      documentCount: 1,
    }));
  }

  it('accepts 1500 rows and refuses 1501 by name', () => {
    expect(elsterZmCsvFormat.build(inputFor(rowsOf(ZM_MAX_ROWS))).content.split('\n')).toHaveLength(
      ZM_MAX_ROWS + 3,
    );
    const refuse = () => elsterZmCsvFormat.build(inputFor(rowsOf(ZM_MAX_ROWS + 1)));
    expect(refuse).toThrow(ZmRowLimitExceededError);
    expect(refuse).toThrow(PeriodExportRefusedError);
  });

  it('refuses an empty period, a VAT ID the import cannot read and a supply kind without a code', () => {
    expect(() => elsterZmCsvFormat.build(inputFor([]))).toThrow(ZmNoRowsError);
    expect(() =>
      elsterZmCsvFormat.build(
        inputFor([{ keys: { buyerVatId: '12', supplyKind: 'goods' }, amountMinor: 100, documentCount: 1 }]),
      ),
    ).toThrow(ZmRowNotImportableError);
    expect(() =>
      elsterZmCsvFormat.build(
        inputFor([
          { keys: { buyerVatId: 'AAU12345678', supplyKind: 'other' }, amountMinor: 100, documentCount: 1 },
        ]),
      ),
    ).toThrow(ZmRowNotImportableError);
  });
});

describe('the ZM obligation', () => {
  const obligation = zmObligation();
  const sellerCountryCode = obligation.authority.countryCode;
  const attributes = defaultCompanyProfileCatalog.attributesFor(sellerCountryCode);

  function operation(overrides: Partial<DeclarationOperation> = {}): DeclarationOperation {
    return {
      kind: 'invoice',
      sellerCountryCode,
      buyerType: 'COMPANY',
      buyerCountryCode: 'AA',
      buyerInSellerTaxUnion: true,
      documentIssueDate: '2026-02-10',
      companyProfile: companyProfileValues(undefined, attributes, { exemptVat: false }),
      vatOnCollection: true,
      ...overrides,
    };
  }

  it('counts a sale to a business in the seller tax union', () => {
    expect(classifyObligation(obligation, operation()).status).toBe('in');
  });

  it('leaves out a small business, a private buyer, a domestic buyer and a buyer outside the union', () => {
    const smallBusiness = companyProfileValues(undefined, attributes, { exemptVat: true });
    expect(classifyObligation(obligation, operation({ companyProfile: smallBusiness })).status).toBe('out');
    expect(classifyObligation(obligation, operation({ buyerType: 'INDIVIDUAL' })).status).toBe('out');
    expect(classifyObligation(obligation, operation({ buyerCountryCode: sellerCountryCode })).status).toBe(
      'out',
    );
    expect(classifyObligation(obligation, operation({ buyerInSellerTaxUnion: false })).status).toBe('out');
  });

  it('does not guess when the tax union of the operation is unknown', () => {
    expect(classifyObligation(obligation, operation({ buyerInSellerTaxUnion: undefined })).status).toBe(
      'undetermined',
    );
  });
});
