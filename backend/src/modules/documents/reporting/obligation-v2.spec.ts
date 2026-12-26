import { describe, expect, it } from 'vitest';
import { ALL_REPORTING_OBLIGATION_FILES } from './data/all';
import {
  assertValidReportingObligation,
  assertValidReportingObligationFileV2,
  CountryReportingObligationFileV2,
  InvalidReportingObligationError,
  ReportingObligation,
} from './obligation-v2';
import { InvalidReportingObligationProvenanceError } from './schema';

const CONTEXT = 'test.json#reporting';

/** What a JSON file can hold where the type would refuse it: each refusal case writes such a value. */
// biome-ignore lint/suspicious/noExplicitAny: the refusal cases deliberately write values the type forbids.
type Loose = Record<string, any>;

const legal = { kind: 'legal' as const, sourceText: 'Art. 1', sourceCheckedAt: '2026-11-13' };

function valid(): ReportingObligation {
  return {
    id: 'vies:summary',
    authority: { countryCode: 'DE', name: 'Bundeszentralamt für Steuern' },
    kind: 'summary',
    trigger: 'period-end',
    scope: { documentTypes: ['invoice', 'credit-note'], transactions: [{ transactions: 'international' }] },
    sellerConditions: { companyProfile: { ecSalesListPeriod: ['MONTHLY'] } },
    applicability: [{ from: '2020-01-01', until: '2030-01-01', provenance: legal }],
    legalBasis: { provenance: legal, validFrom: '2010-01-01' },
    timing: { period: 'month' },
    channels: [
      { dischargedBy: 'export', id: 'zm-csv', unit: 'period' },
      { dischargedBy: 'manual', id: 'elster', unit: 'period' },
    ],
  };
}

/** A deep copy of the valid obligation with one change applied, typed loosely on purpose: each case
 *  writes a value the type would refuse, which is exactly what a JSON file can hold. */
function withChange(change: (o: Loose) => void): ReportingObligation {
  const copy = structuredClone(valid()) as Loose;
  change(copy);
  return copy as ReportingObligation;
}

describe('v2 reporting obligation validator', () => {
  it('accepts a complete obligation', () => {
    expect(() => assertValidReportingObligation(valid(), CONTEXT)).not.toThrow();
  });

  it('accepts a per-document obligation with a deadline and no optional fields', () => {
    const minimal: ReportingObligation = {
      id: 'x',
      authority: { countryCode: 'PT' },
      kind: 'data',
      trigger: 'issued',
      scope: { documentTypes: ['invoice'] },
      legalBasis: { provenance: legal },
      timing: { deadline: { daysAfterTrigger: 5 } },
      channels: [{ dischargedBy: 'provider', id: 'pt-at', unit: 'document' }],
    };
    expect(() => assertValidReportingObligation(minimal, CONTEXT)).not.toThrow();
  });

  const refusals: [string, (o: Loose) => void, RegExp][] = [
    ['a missing id', (o) => delete o.id, /missing its "id"/],
    ['a blank id', (o) => (o.id = '  '), /missing its "id"/],
    ['a lowercase authority country', (o) => (o.authority.countryCode = 'de'), /authority\.countryCode/],
    ['a missing authority', (o) => delete o.authority, /authority\.countryCode/],
    ['an empty authority name', (o) => (o.authority.name = ' '), /empty "authority\.name"/],
    ['an unknown kind', (o) => (o.kind = 'notice'), /unknown "kind" "notice"/],
    ['an unknown trigger', (o) => (o.trigger = 'paid'), /unknown "trigger" "paid"/],
    [
      'a lifecycle status on an export channel',
      (o) => (o.channels[0].lifecycleStatus = 'fr:212'),
      /only a provider channel of a payment obligation/,
    ],
    ['an empty lifecycle status', (o) => (o.channels[0].lifecycleStatus = ' '), /empty "lifecycleStatus"/],
    ['a flow on an export channel', (o) => (o.channels[0].flow = '10.1'), /only a provider channel carries/],
    ['an empty flow', (o) => (o.channels[0].flow = ' '), /empty "flow"/],
    ['no document types', (o) => (o.scope.documentTypes = []), /no "scope\.documentTypes"/],
    ['a missing scope', (o) => delete o.scope, /no "scope\.documentTypes"/],
    ['an unknown document type', (o) => (o.scope.documentTypes = ['quote']), /unknown document type "quote"/],
    [
      'a document type listed twice',
      (o) => (o.scope.documentTypes = ['invoice', 'invoice']),
      /document type twice/,
    ],
    ['an empty transaction list', (o) => (o.scope.transactions = []), /"scope\.transactions" that is not/],
    [
      'an unknown transaction category',
      (o) => (o.scope.transactions = [{ transactions: 'b2g' }]),
      /unknown scope transaction category "b2g"/,
    ],
    [
      'an unknown buyer establishment',
      (o) => (o.scope.transactions = [{ transactions: 'b2c', buyerEstablishment: 'abroad' }]),
      /unknown "scope\.buyerEstablishment"/,
    ],
    [
      'an unknown buyer tax union',
      (o) => (o.scope.transactions = [{ transactions: 'international', buyerTaxUnion: 'MERCOSUR' }]),
      /unknown "scope\.buyerTaxUnion"/,
    ],
    [
      'an empty buyer type list',
      (o) => (o.scope.transactions = [{ transactions: 'b2c', buyerType: [] }]),
      /empty "scope\.buyerType"/,
    ],
    [
      'an unknown buyer type',
      (o) => (o.scope.transactions = [{ transactions: 'b2c', buyerType: ['ROBOT'] }]),
      /unknown "scope\.buyerType" party type "ROBOT"/,
    ],
    [
      'a non-boolean VAT-on-collection condition',
      (o) => (o.scope.transactions = [{ transactions: 'payments', vatOnCollection: 'yes' }]),
      /non-boolean "scope\.vatOnCollection"/,
    ],
    [
      'a non-boolean exempt-operation exclusion',
      (o) => (o.scope.transactions = [{ transactions: 'b2c', excludesExemptOperations: 'yes' }]),
      /non-boolean "scope\.excludesExemptOperations"/,
    ],
    [
      'empty seller conditions',
      (o) => (o.sellerConditions = { companyProfile: {} }),
      /"sellerConditions\.companyProfile" must be a non-empty object/,
    ],
    [
      'a non-boolean tax union condition',
      (o) => (o.scope.transactions = [{ transactions: 'international', sameTaxUnion: 'yes' }]),
      /non-boolean "scope\.sameTaxUnion"/,
    ],
    [
      'a seller condition with no values',
      (o) => (o.sellerConditions = { companyProfile: { sizeCategory: [] } }),
      /condition "sizeCategory" has no non-empty value list/,
    ],
    [
      'a seller condition with a blank value',
      (o) => (o.sellerConditions = { companyProfile: { sizeCategory: [''] } }),
      /condition "sizeCategory" holds an empty or non-string value/,
    ],
    ['an empty applicability list', (o) => (o.applicability = []), /"applicability" that is not/],
    ['a window with no start', (o) => delete o.applicability[0].from, /applicability window with no "from"/],
    [
      'a window with a malformed start',
      (o) => (o.applicability[0].from = '01/01/2020'),
      /"from" is not a YYYY-MM-DD/,
    ],
    [
      'a window with an impossible date',
      (o) => (o.applicability[0].from = '2026-02-30'),
      /"from" is not a YYYY-MM-DD/,
    ],
    [
      'a window ending before it starts',
      (o) => (o.applicability[0].until = '2019-12-31'),
      /"until" \(2019-12-31\) is not after "from"/,
    ],
    [
      'a window with an empty profile condition',
      (o) => (o.applicability[0].when = { companyProfile: {} }),
      /"applicability\.when\.companyProfile" must be a non-empty object/,
    ],
    ['no legal basis', (o) => delete o.legalBasis, /no "legalBasis"/],
    [
      'a legal basis with no citation',
      (o) => (o.legalBasis.provenance = { kind: 'legal', sourceCheckedAt: '2026-11-13' }),
      /legal basis claims "legal" provenance but is missing sourceText/,
    ],
    [
      'a legal basis valid until before it is valid from',
      (o) => (o.legalBasis.validUntil = '2009-01-01'),
      /"validUntil" \(2009-01-01\) is not after "validFrom"/,
    ],
    [
      'timing with both forms',
      (o) => (o.timing = { period: 'month', deadline: { daysAfterTrigger: 1 } }),
      /exactly one/,
    ],
    ['empty timing', (o) => (o.timing = {}), /exactly one/],
    [
      'deadline exceptions on a period',
      (o) => (o.timing = { period: 'month', exceptions: [] }),
      /without a "timing\.deadline"/,
    ],
    [
      'an empty exception list',
      (o) => (o.timing = { deadline: { daysAfterTrigger: 1 }, exceptions: [] }),
      /not a non-empty array/,
    ],
    [
      'a deadline exception with no condition',
      (o) => (o.timing = { deadline: { daysAfterTrigger: 1 }, exceptions: [{ when: {} }] }),
      /names no known condition/,
    ],
    ['an unknown period', (o) => (o.timing = { period: 'week' }), /unknown "timing\.period" "week"/],
    [
      'a negative deadline',
      (o) => {
        o.timing = { deadline: { daysAfterTrigger: -1 } };
        o.trigger = 'sent';
        o.channels = [{ dischargedBy: 'provider', id: 'p', unit: 'document' }];
      },
      /"daysAfterTrigger" is not a non-negative integer/,
    ],
    [
      'a deadline day past the 28th',
      (o) => {
        o.timing = { deadline: { monthsAfterTrigger: 1, dayOfMonth: 31 } };
        o.trigger = 'sent';
        o.channels = [{ dischargedBy: 'provider', id: 'p', unit: 'document' }];
      },
      /"dayOfMonth" is not an integer from 1 to 28/,
    ],
    [
      'a negative month offset',
      (o) => {
        o.timing = { deadline: { monthsAfterTrigger: -1, dayOfMonth: 5 } };
        o.trigger = 'sent';
        o.channels = [{ dischargedBy: 'provider', id: 'p', unit: 'document' }];
      },
      /"monthsAfterTrigger" is not a non-negative integer/,
    ],
    [
      'a deadline mixing both forms',
      (o) => {
        o.timing = { deadline: { daysAfterTrigger: 3, dayOfMonth: 5 } };
        o.trigger = 'sent';
        o.channels = [{ dischargedBy: 'provider', id: 'p', unit: 'document' }];
      },
      /neither \{ "daysAfterTrigger" \} nor/,
    ],
    [
      'a day of month with no month offset',
      (o) => {
        o.timing = { deadline: { dayOfMonth: 5 } };
        o.trigger = 'sent';
        o.channels = [{ dischargedBy: 'provider', id: 'p', unit: 'document' }];
      },
      /neither \{ "daysAfterTrigger" \} nor/,
    ],
    ['an empty timing note', (o) => (o.timingNote = ''), /empty "timingNote"/],
    ['no channels', (o) => (o.channels = []), /no "channels"/],
    [
      'an unknown discharger',
      (o) => (o.channels[0].dischargedBy = 'email'),
      /unknown "dischargedBy" "email"/,
    ],
    ['a channel with no id', (o) => (o.channels[0].id = ''), /"export" channel with no "id"/],
    ['an unknown unit', (o) => (o.channels[0].unit = 'batch'), /unknown "unit" "batch"/],
    [
      'an empty platform id',
      (o) => (o.channels[0].platformId = ' '),
      /channel "zm-csv" has an empty "platformId"/,
    ],
    [
      'the same channel twice',
      (o) => (o.channels[1] = { ...o.channels[0] }),
      /channel "export:zm-csv" twice/,
    ],
    [
      'a per-period channel without a period',
      (o) => (o.timing = { deadline: { daysAfterTrigger: 10 } }),
      /is per period but the obligation declares no "timing\.period"/,
    ],
    [
      'a per-document channel on a period-end trigger',
      (o) => (o.channels[0].unit = 'document'),
      /is per document but the obligation is triggered at period end/,
    ],
  ];

  it.each(refusals)('refuses %s', (_label, change, message) => {
    let thrown: unknown;
    try {
      assertValidReportingObligation(withChange(change), CONTEXT);
    } catch (error) {
      thrown = error;
    }
    // Provenance and scope-entry rules live in `schema.ts` and throw its error class.
    expect(thrown).toBeInstanceOf(Error);
    expect([InvalidReportingObligationError, InvalidReportingObligationProvenanceError]).toContain(
      (thrown as Error).constructor,
    );
    expect((thrown as Error).message).toMatch(message);
    expect((thrown as Error).message).toContain(CONTEXT);
  });

  it('accepts a lifecycle status on the provider channel of a payment obligation', () => {
    const payment = withChange((o) => {
      o.trigger = 'payment';
      delete o.timing;
      o.timing = { deadline: { daysAfterTrigger: 10 } };
      o.scope.transactions = [{ transactions: 'payments', buyerType: ['COMPANY'] }];
      o.channels = [{ dischargedBy: 'provider', id: 'fr-pa', unit: 'document', lifecycleStatus: 'fr:212' }];
    });
    expect(() => assertValidReportingObligation(payment, CONTEXT)).not.toThrow();
  });

  it('accepts a flow on a provider channel', () => {
    const routed = withChange((o) => {
      o.trigger = 'sent';
      o.timing = { deadline: { daysAfterTrigger: 10 } };
      o.channels = [{ dischargedBy: 'provider', id: 'fr-pa', unit: 'document', flow: '10.1' }];
    });
    expect(() => assertValidReportingObligation(routed, CONTEXT)).not.toThrow();
  });

  it('refuses a file that uses one obligation id twice', () => {
    const file: CountryReportingObligationFileV2 = { countryCode: 'DE', obligations: [valid(), valid()] };
    expect(() => assertValidReportingObligationFileV2(file, CONTEXT)).toThrow(
      new InvalidReportingObligationError(`${CONTEXT}: obligation id "vies:summary" is used twice.`),
    );
  });

  it('refuses a file with no valid country code', () => {
    expect(() =>
      assertValidReportingObligationFileV2({ countryCode: 'DEU', obligations: [] }, CONTEXT),
    ).toThrow(InvalidReportingObligationError);
  });
});

describe('the shipped reporting files', () => {
  const shipped = Object.fromEntries(ALL_REPORTING_OBLIGATION_FILES.map((f) => [f.countryCode, f]));

  it('Portugal declares every invoice and credit note through its provider once issued, by the 5th of next month', () => {
    expect(
      shipped.PT.obligations.map((o) => [o.id, o.kind, o.trigger, o.scope, o.channels, o.timing]),
    ).toEqual([
      [
        'pt-at:invoice',
        'data',
        'issued',
        { documentTypes: ['invoice'] },
        [{ dischargedBy: 'provider', id: 'pt-at', unit: 'document' }],
        { deadline: { monthsAfterTrigger: 1, dayOfMonth: 5 } },
      ],
      [
        'pt-at:credit-note',
        'data',
        'issued',
        { documentTypes: ['credit-note'] },
        [{ dischargedBy: 'provider', id: 'pt-at', unit: 'document' }],
        { deadline: { monthsAfterTrigger: 1, dayOfMonth: 5 } },
      ],
    ]);
    expect(shipped.PT.obligations.every((o) => o.authority.countryCode === 'PT')).toBe(true);
    expect(shipped.PT.obligations.every((o) => o.timingNote?.includes('DL 198/2012, art. 3'))).toBe(true);
  });

  it('France keeps the transport obligation, the B2C obligation and the payment obligation apart', () => {
    expect(shipped.FR.obligations.map((o) => [o.id, o.trigger, o.channels[0].dischargedBy])).toEqual([
      ['pdp:invoice:b2b-domestic', 'sent', 'transport'],
      ['fr-pa:invoice:b2c', 'sent', 'provider'],
      ['fr-pa:invoice:payments', 'payment', 'provider'],
      ['fr-pa:invoice:payments-b2b-domestic', 'payment', 'provider'],
      ['fr-pa:invoice:b2b-international', 'sent', 'provider'],
      ['fr-pa:invoice:payments-b2b-international', 'payment', 'provider'],
    ]);
    // One accredited platform behind both registry ids: the transport channel names it.
    expect(shipped.FR.obligations.map((o) => o.channels[0].platformId)).toEqual([
      'fr-pa',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(
      shipped.FR.obligations.map((o) => [
        o.id,
        o.scope.transactions?.map((entry) => entry.excludesExemptOperations),
      ]),
    ).toEqual([
      ['pdp:invoice:b2b-domestic', [undefined]],
      ['fr-pa:invoice:b2c', [true]],
      ['fr-pa:invoice:payments', [true]],
      ['fr-pa:invoice:payments-b2b-domestic', [true]],
      ['fr-pa:invoice:b2b-international', [undefined]],
      ['fr-pa:invoice:payments-b2b-international', [true]],
    ]);
    const payments = shipped.FR.obligations.find((o) => o.id === 'fr-pa:invoice:payments');
    expect(payments?.timingNote).toMatch(/^One payment declaration per month under both réel normal regimes/);
    // Every accredited-platform obligation starts on size-tiered dates read from the company profile.
    const platform = shipped.FR.obligations.filter((o) => o.channels[0].dischargedBy === 'provider');
    for (const obligation of platform) {
      const windows = obligation.applicability ?? [];
      expect(windows.length).toBeGreaterThan(0);
      expect(windows.every((w) => w.when?.companyProfile)).toBe(true);
    }
  });
});

describe('v2 obligation aggregation block', () => {
  function aggregated(): ReportingObligation {
    return {
      ...valid(),
      aggregation: {
        groupBy: ['buyerVatId', 'supplyKind'],
        amountField: 'net',
        currency: 'EUR',
        rounding: { to: 'major', method: 'half-up' },
        due: { monthsAfterPeriodEnd: 1, dayOfMonth: 25 },
      },
    };
  }

  function aggregatedWith(change: (o: Loose) => void): ReportingObligation {
    const copy = structuredClone(aggregated()) as Loose;
    change(copy);
    return copy as ReportingObligation;
  }

  it('accepts a summary obligation with a per-period export channel and a full aggregation', () => {
    expect(() => assertValidReportingObligation(aggregated(), CONTEXT)).not.toThrow();
  });

  const refusals: [string, (o: Loose) => void, RegExp][] = [
    ['a non-summary obligation', (o) => (o.kind = 'return'), /is not a "summary" obligation/],
    [
      'no per-period export channel',
      (o) => (o.channels = [{ dischargedBy: 'manual', id: 'step', unit: 'period' }]),
      /no "export" channel with unit "period"/,
    ],
    ['no group keys', (o) => (o.aggregation.groupBy = []), /no "groupBy" keys/],
    [
      'an unknown group key',
      (o) => (o.aggregation.groupBy = ['colour']),
      /unknown "aggregation\.groupBy" key "colour"/,
    ],
    [
      'a repeated group key',
      (o) => (o.aggregation.groupBy = ['supplyKind', 'supplyKind']),
      /lists a key twice/,
    ],
    [
      'an unknown amount field',
      (o) => (o.aggregation.amountField = 'tip'),
      /unknown "aggregation\.amountField"/,
    ],
    ['a lowercase currency', (o) => (o.aggregation.currency = 'eur'), /no valid "aggregation\.currency"/],
    [
      'an unknown rounding target',
      (o) => (o.aggregation.rounding.to = 'tenth'),
      /"aggregation\.rounding\.to"/,
    ],
    [
      'an unknown rounding method',
      (o) => (o.aggregation.rounding.method = 'up'),
      /"aggregation\.rounding\.method"/,
    ],
    ['a missing rounding', (o) => delete o.aggregation.rounding, /"aggregation\.rounding\.to"/],
    [
      'a due day of 29',
      (o) => (o.aggregation.due.dayOfMonth = 29),
      /"dayOfMonth" is not an integer from 1 to 28/,
    ],
    [
      'a negative due month offset',
      (o) => (o.aggregation.due.monthsAfterPeriodEnd = -1),
      /"monthsAfterPeriodEnd" is not a non-negative integer/,
    ],
    ['a missing due', (o) => delete o.aggregation.due, /"monthsAfterPeriodEnd"/],
  ];

  it.each(refusals)('refuses %s with a named error naming the obligation', (_name, change, message) => {
    const obligation = aggregatedWith(change);
    expect(() => assertValidReportingObligation(obligation, CONTEXT)).toThrow(
      InvalidReportingObligationError,
    );
    expect(() => assertValidReportingObligation(obligation, CONTEXT)).toThrow(message);
    expect(() => assertValidReportingObligation(obligation, CONTEXT)).toThrow(/obligation "vies:summary"/);
  });
});
