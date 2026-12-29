/**
 * The classifier against the REAL French country file, never a hand-built copy: a rule that drifted
 * from `countries/data/fr.json` would pass a fixture forever while declaring the wrong operations.
 */
import { describe, expect, it } from 'vitest';

import { ALL_REPORTING_OBLIGATION_FILES } from './data/all';
import { classifyObligation, DeclarationOperation, issuedBeforeObligationReason } from './classify';
import { ReportingObligation } from './obligation-v2';

const FR = ALL_REPORTING_OBLIGATION_FILES.find((file) => file.countryCode === 'FR');
if (!FR) throw new Error('The French reporting file is missing.');

function frObligation(id: string): ReportingObligation {
  const found = FR?.obligations.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`The French reporting file has no "${id}" obligation.`);
  return found;
}
const b2cObligation = frObligation('fr-pa:invoice:b2c');
const paymentObligation = frObligation('fr-pa:invoice:payments');
const b2bPaymentObligation = frObligation('fr-pa:invoice:payments-b2b-domestic');
const internationalObligation = frObligation('fr-pa:invoice:b2b-international');
const internationalPaymentObligation = frObligation('fr-pa:invoice:payments-b2b-international');

function operation(overrides: Partial<DeclarationOperation> = {}): DeclarationOperation {
  return {
    kind: 'invoice',
    sellerCountryCode: 'FR',
    buyerType: 'INDIVIDUAL',
    buyerCountryCode: 'FR',
    documentIssueDate: '2027-10-01',
    companyProfile: { sizeCategory: 'SME', vatGroupMember: 'NOT_MEMBER', vatRegime: 'REAL_MONTHLY' },
    vatOnCollection: true,
    lineNatures: ['service'],
    ...overrides,
  };
}

describe('classifyObligation  -  the French B2C obligation', () => {
  it('is in for a domestic sale to a private buyer once the company is bound', () => {
    expect(classifyObligation(b2cObligation, operation()).status).toBe('in');
  });

  it('is out for a business buyer, domestic or foreign, which the B2B facts cover', () => {
    expect(classifyObligation(b2cObligation, operation({ buyerType: 'COMPANY' })).status).toBe('out');
    expect(
      classifyObligation(b2cObligation, operation({ buyerType: 'COMPANY', buyerCountryCode: 'DE' })).status,
    ).toBe('out');
  });

  it('is out for a business buyer even when the seller size category is undeclared', () => {
    expect(
      classifyObligation(b2cObligation, operation({ buyerType: 'COMPANY', companyProfile: {} })).status,
    ).toBe('out');
  });

  it('is undetermined when the client has no type, never guessed as B2C', () => {
    expect(classifyObligation(b2cObligation, operation({ buyerType: undefined })).status).toBe(
      'undetermined',
    );
  });

  it('is undetermined when the buyer country cannot be resolved', () => {
    expect(classifyObligation(b2cObligation, operation({ buyerCountryCode: undefined })).status).toBe(
      'undetermined',
    );
  });

  it('is in for a seller under the franchise en base (art. 293 B is not an art. 261 exemption)', () => {
    expect(
      classifyObligation(
        b2cObligation,
        operation({
          companyProfile: { sizeCategory: 'LARGE', vatRegime: 'FRANCHISE' },
          vatOnCollection: false,
        }),
      ).status,
    ).toBe('in');
  });
});

describe('classifyObligation  -  the size-tiered calendar', () => {
  it('binds a large company from 2026-09-01', () => {
    expect(
      classifyObligation(
        b2cObligation,
        operation({ documentIssueDate: '2026-09-01', companyProfile: { sizeCategory: 'LARGE' } }),
      ).status,
    ).toBe('in');
  });

  it('binds an SME from 2027-09-01 and leaves it out before that date', () => {
    const sme = operation({
      documentIssueDate: '2027-08-31',
      companyProfile: { sizeCategory: 'SME', vatGroupMember: 'NOT_MEMBER' },
    });
    expect(classifyObligation(b2cObligation, sme).status).toBe('out');
    expect(classifyObligation(b2cObligation, { ...sme, documentIssueDate: '2027-09-01' }).status).toBe('in');
  });

  it('binds a member of an assujetti unique from 2026-09-01 whatever its size', () => {
    expect(
      classifyObligation(
        b2cObligation,
        operation({
          documentIssueDate: '2026-09-01',
          companyProfile: { sizeCategory: 'MICRO', vatGroupMember: 'MEMBER' },
        }),
      ).status,
    ).toBe('in');
  });

  it('is undetermined without a company size category, never declared on a guess', () => {
    const verdict = classifyObligation(b2cObligation, operation({ companyProfile: {} }));
    expect(verdict.status).toBe('undetermined');
    if (verdict.status === 'undetermined') expect(verdict.reason).toContain('sizeCategory');
  });

  it('is undetermined for an SME whose VAT-group membership is undeclared', () => {
    expect(
      classifyObligation(b2cObligation, operation({ companyProfile: { sizeCategory: 'SME' } })).status,
    ).toBe('undetermined');
  });
});

describe('classifyObligation  -  a document issued before the obligation starts (#1421)', () => {
  const oldPayment = (documentIssueDate: string, overrides: Partial<DeclarationOperation> = {}) =>
    operation({
      kind: 'payment',
      documentIssueDate,
      payment: { amountMinor: 12000, paidAt: '2027-10-05' },
      lineNatures: undefined,
      ...overrides,
    });

  it.each([paymentObligation, b2bPaymentObligation, internationalPaymentObligation])(
    'is out before the earliest start date, whatever else is unknown ($id)',
    (obligation) => {
      const unknown = oldPayment('2026-08-31', {
        buyerType: undefined,
        buyerCountryCode: undefined,
        companyProfile: {},
      });
      expect(classifyObligation(obligation, unknown).status).toBe('out');
    },
  );

  it("is out before the company's own start date, even with an unclassified line", () => {
    expect(classifyObligation(paymentObligation, oldPayment('2027-08-31')).status).toBe('out');
  });

  it('is still undetermined from the start date on, when a line has no nature', () => {
    expect(classifyObligation(paymentObligation, oldPayment('2027-09-01')).status).toBe('undetermined');
  });

  it('is still undetermined after the earliest date when the size category is undeclared', () => {
    const verdict = classifyObligation(
      paymentObligation,
      oldPayment('2026-09-01', { companyProfile: {}, lineNatures: ['service'] }),
    );
    expect(verdict.status).toBe('undetermined');
  });
});

describe('classifyObligation  -  payment data (CGI art. 290 A)', () => {
  const payment = (overrides: Partial<DeclarationOperation> = {}) =>
    operation({ kind: 'payment', payment: { amountMinor: 12000, paidAt: '2027-10-05' }, ...overrides });

  it('is in for a B2C service payment when VAT is due on collection', () => {
    expect(classifyObligation(paymentObligation, payment()).status).toBe('in');
  });

  it('is out when the company opted for VAT on debits', () => {
    expect(classifyObligation(paymentObligation, payment({ vatOnCollection: false })).status).toBe('out');
  });

  it('is out for a goods-only invoice', () => {
    expect(classifyObligation(paymentObligation, payment({ lineNatures: ['goods'] })).status).toBe('out');
  });

  it('is out when the only service line is free', () => {
    const freeDelivery = payment({
      lineNatures: ['goods', 'service'],
      lineVatRatePercents: [20, 20],
      lineNetAmounts: [100, 0],
    });
    expect(classifyObligation(paymentObligation, freeDelivery).status).toBe('out');
  });

  it('is in when a free service line stands beside a paid one', () => {
    const paidService = payment({
      lineNatures: ['service', 'service'],
      lineVatRatePercents: [20, 20],
      lineNetAmounts: [100, 0],
    });
    expect(classifyObligation(paymentObligation, paidService).status).toBe('in');
  });

  it('is undetermined when a line has no article, so its nature is unknown', () => {
    expect(classifyObligation(paymentObligation, payment({ lineNatures: undefined })).status).toBe(
      'undetermined',
    );
  });

  it('is out for a business buyer, which the domestic B2B fact covers', () => {
    expect(classifyObligation(paymentObligation, payment({ buyerType: 'COMPANY' })).status).toBe('out');
  });

  it('is out for a business buyer even when the seller size category is undeclared', () => {
    expect(
      classifyObligation(paymentObligation, payment({ buyerType: 'COMPANY', companyProfile: {} })).status,
    ).toBe('out');
  });

  it('is out for a seller under the franchise en base, pending counsel on art. 290 A', () => {
    const verdict = classifyObligation(
      paymentObligation,
      payment({ companyProfile: { sizeCategory: 'LARGE', vatRegime: 'FRANCHISE' }, vatOnCollection: false }),
    );
    expect(verdict.status).toBe('out');
    expect(verdict.reason).toContain('franchise');
  });

  it('does not fire the payment fact on the invoice trigger', () => {
    expect(classifyObligation(paymentObligation, operation()).status).toBe('out');
  });

  it('does not fire the invoice fact on the payment trigger', () => {
    expect(classifyObligation(b2cObligation, payment()).status).toBe('out');
  });
});

describe('classifyObligation  -  domestic B2B payment status (CGI art. 290 A)', () => {
  const payment = (overrides: Partial<DeclarationOperation> = {}) =>
    operation({
      kind: 'payment',
      buyerType: 'COMPANY',
      payment: { amountMinor: 12000, paidAt: '2027-10-05' },
      ...overrides,
    });

  it('is in for a domestic business buyer paying a service invoice', () => {
    expect(classifyObligation(b2bPaymentObligation, payment()).status).toBe('in');
  });

  it('is out for a private buyer, which the B2C payment fact covers', () => {
    expect(classifyObligation(b2bPaymentObligation, payment({ buyerType: 'INDIVIDUAL' })).status).toBe('out');
  });

  it('is out for a business buyer established abroad', () => {
    expect(classifyObligation(b2bPaymentObligation, payment({ buyerCountryCode: 'DE' })).status).toBe('out');
  });

  it('is undetermined when the buyer country is unknown', () => {
    expect(classifyObligation(b2bPaymentObligation, payment({ buyerCountryCode: undefined })).status).toBe(
      'undetermined',
    );
  });

  it('is out for a seller under the franchise en base, pending counsel on art. 290 A', () => {
    const verdict = classifyObligation(
      b2bPaymentObligation,
      payment({ companyProfile: { sizeCategory: 'LARGE', vatRegime: 'FRANCHISE' }, vatOnCollection: false }),
    );
    expect(verdict.status).toBe('out');
  });

  it('is out under the option for VAT on debits, and for a goods-only invoice', () => {
    expect(classifyObligation(b2bPaymentObligation, payment({ vatOnCollection: false })).status).toBe('out');
    expect(classifyObligation(b2bPaymentObligation, payment({ lineNatures: ['goods'] })).status).toBe('out');
  });

  it('never covers the invoice data itself', () => {
    const invoiceData = payment({ kind: 'invoice', payment: undefined });
    expect(classifyObligation(b2bPaymentObligation, invoiceData).status).toBe('out');
  });

  it('declares the payment as the lifecycle status of the deposited invoice', () => {
    expect(b2bPaymentObligation.channels).toEqual([
      { dischargedBy: 'provider', id: 'fr-pa', unit: 'document', lifecycleStatus: 'fr:212' },
    ]);
  });
});

describe('classifyObligation  -  international B2B transaction data (CGI art. 290 I 1°)', () => {
  const sale = (overrides: Partial<DeclarationOperation> = {}) =>
    classifyObligation(internationalObligation, operation({ buyerType: 'COMPANY', ...overrides }));

  it('is in for a business buyer established in another EU member state', () => {
    expect(sale({ buyerCountryCode: 'DE' }).status).toBe('in');
  });

  it('is in for a business buyer established outside the EU', () => {
    expect(sale({ buyerCountryCode: 'US' }).status).toBe('in');
  });

  it('is out for a domestic business buyer, whose e-invoice the platform already carries', () => {
    expect(sale().status).toBe('out');
  });

  it('is out for a private buyer, which the B2C fact covers', () => {
    expect(sale({ buyerType: 'INDIVIDUAL', buyerCountryCode: 'DE' }).status).toBe('out');
  });

  it('is undetermined when the buyer country is unknown, never guessed', () => {
    expect(sale({ buyerCountryCode: undefined }).status).toBe('undetermined');
  });

  it('stays in for a sale whose every line is at 0%: exports and intra-EU supplies are in scope', () => {
    const exempt = sale({ buyerCountryCode: 'DE', lineVatRatePercents: [0, 0] });
    expect(exempt.status).toBe('in');
  });

  it('never covers a payment', () => {
    const paid = sale({
      kind: 'payment',
      buyerCountryCode: 'DE',
      payment: { amountMinor: 12000, paidAt: '2027-10-05' },
    });
    expect(paid.status).toBe('out');
  });

  it('routes the data through the international transaction flow, never the B2C route', () => {
    expect(internationalObligation.channels).toEqual([
      { dischargedBy: 'provider', id: 'fr-pa', unit: 'document', flow: '10.1' },
    ]);
  });
});

describe('classifyObligation  -  international B2B payment data (CGI art. 290 A)', () => {
  const paid = (overrides: Partial<DeclarationOperation> = {}) =>
    classifyObligation(
      internationalPaymentObligation,
      operation({
        kind: 'payment',
        buyerType: 'COMPANY',
        buyerCountryCode: 'DE',
        payment: { amountMinor: 12000, paidAt: '2027-10-05' },
        ...overrides,
      }),
    );

  it('is in for a foreign business buyer paying a taxed service invoice', () => {
    expect(paid({ lineVatRatePercents: [20] }).status).toBe('in');
  });

  it('is out for a domestic business buyer, which the payment status covers', () => {
    expect(paid({ buyerCountryCode: 'FR' }).status).toBe('out');
  });

  it('is out when every line is at 0%: no French VAT falls due on collection', () => {
    expect(paid({ lineVatRatePercents: [0] }).status).toBe('out');
  });

  it('is out under the option for VAT on debits, and for a goods-only invoice', () => {
    expect(paid({ vatOnCollection: false }).status).toBe('out');
    expect(paid({ lineNatures: ['goods'] }).status).toBe('out');
  });

  it('routes the payment through the international payment flow', () => {
    expect(internationalPaymentObligation.channels).toEqual([
      { dischargedBy: 'provider', id: 'fr-pa', unit: 'document', flow: '10.2' },
    ]);
  });
});

describe('classifyObligation  -  exempt operations (CGI art. 290 excludes art. 261 to 261 E)', () => {
  const sale = (overrides: Partial<DeclarationOperation>) =>
    classifyObligation(b2cObligation, operation(overrides));
  const paid = (overrides: Partial<DeclarationOperation>) =>
    classifyObligation(
      paymentObligation,
      operation({ kind: 'payment', payment: { amountMinor: 12000, paidAt: '2027-10-05' }, ...overrides }),
    );
  const franchise = { sizeCategory: 'LARGE', vatRegime: 'FRANCHISE' };

  it('the French B2C and payment facts exclude exempt operations in the country data, not in code', () => {
    const payments = [paymentObligation, b2bPaymentObligation, internationalPaymentObligation];
    for (const obligation of [b2cObligation, ...payments]) {
      const entries = obligation.scope.transactions ?? [];
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.every((entry) => entry.excludesExemptOperations === true)).toBe(true);
    }
  });

  it('the international B2B transaction fact keeps exports and intra-EU supplies in scope', () => {
    const entries = internationalObligation.scope.transactions ?? [];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.excludesExemptOperations === undefined)).toBe(true);
  });

  it('is in for a sale whose lines are all taxed', () => {
    expect(sale({ lineVatRatePercents: [20, 5.5] }).status).toBe('in');
  });

  it('is out for a sale whose every line is at 0% from a seller outside the franchise', () => {
    const verdict = sale({ lineVatRatePercents: [0, 0] });
    expect(verdict.status).toBe('out');
    expect(verdict.status === 'out' ? verdict.reason : '').toContain('exempt operation');
  });

  it('is undetermined for a sale mixing 0% and taxed lines, never declared on a guess', () => {
    expect(sale({ lineVatRatePercents: [20, 0] }).status).toBe('undetermined');
  });

  it('is in for a seller under the franchise en base, whose lines are all at 0%', () => {
    const verdict = sale({ companyProfile: franchise, vatOnCollection: false, lineVatRatePercents: [0] });
    expect(verdict.status).toBe('in');
  });

  it('leaves the check to the declaration job while the rates are unknown', () => {
    expect(sale({ lineVatRatePercents: undefined }).status).toBe('in');
  });

  it('ignores lines with no usable rate when judging the others', () => {
    expect(sale({ lineVatRatePercents: [null, 20] }).status).toBe('in');
  });

  it('is out for the payment of an exempt service invoice', () => {
    expect(paid({ lineVatRatePercents: [0] }).status).toBe('out');
  });

  it('stays out, not blocked, for a mixed invoice issued before the company start date', () => {
    expect(sale({ documentIssueDate: '2027-08-31', lineVatRatePercents: [20, 0] }).status).toBe('out');
  });

  it('stays out, not blocked, for a mixed invoice to a business buyer', () => {
    expect(sale({ buyerType: 'COMPANY', lineVatRatePercents: [20, 0] }).status).toBe('out');
  });
});

describe('classifyObligation  -  windows and seller conditions', () => {
  const provenance = { kind: 'unverified' as const, resolutionNote: 'fixture' };
  const base: ReportingObligation = {
    id: 'zz-data',
    authority: { countryCode: 'ZZ' },
    kind: 'data',
    trigger: 'sent',
    scope: { documentTypes: ['invoice'] },
    legalBasis: { provenance },
    channels: [{ dischargedBy: 'provider', id: 'zz-api', unit: 'document' }],
  };

  it('an obligation with no scope, window or seller condition needs no operation', () => {
    expect(classifyObligation(base, undefined)).toEqual({ status: 'in', scope: 'all' });
  });

  it('a window is open from its first day and closed from its "until" day', () => {
    const windowed = { ...base, applicability: [{ from: '2026-01-01', until: '2027-01-01', provenance }] };
    expect(classifyObligation(windowed, operation({ documentIssueDate: '2025-12-31' })).status).toBe('out');
    expect(classifyObligation(windowed, operation({ documentIssueDate: '2026-01-01' })).status).toBe('in');
    expect(classifyObligation(windowed, operation({ documentIssueDate: '2026-12-31' })).status).toBe('in');
    const closed = classifyObligation(windowed, operation({ documentIssueDate: '2027-01-01' }));
    expect(closed).toEqual({
      status: 'out',
      reason: 'This obligation ended on 2027-01-01 for this company.',
    });
  });

  it('a seller condition: in when met, out when not, undetermined when the profile lacks the key', () => {
    const conditioned = { ...base, sellerConditions: { companyProfile: { vatRegime: ['REAL_MONTHLY'] } } };
    expect(classifyObligation(conditioned, operation()).status).toBe('in');
    expect(
      classifyObligation(conditioned, operation({ companyProfile: { vatRegime: 'REAL_QUARTERLY' } })).status,
    ).toBe('out');
    expect(classifyObligation(conditioned, operation({ companyProfile: {} }))).toEqual({
      status: 'undetermined',
      reason: 'The company has not declared "vatRegime", which decides whether this obligation applies.',
    });
    expect(classifyObligation(conditioned, undefined).status).toBe('undetermined');
  });
});

describe('issuedBeforeObligationReason', () => {
  it('names the start date for an older document and nothing from that date on', () => {
    expect(
      issuedBeforeObligationReason(b2cObligation, operation({ documentIssueDate: '2025-01-01' })),
    ).toContain('This obligation starts on');
    expect(issuedBeforeObligationReason(b2cObligation, operation())).toBeUndefined();
  });
});
