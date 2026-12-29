/**
 * The copy obligation as shipped in the Italian country file, classified against real operations:
 * a domestic sale never asks for a copy, a sale to a business established abroad does, whatever the
 * seller's regime. Country codes appear here only as test data.
 */
import { describe, expect, it } from 'vitest';

import { classifyObligation, DeclarationOperation } from './classify';
import { ALL_REPORTING_OBLIGATION_FILES } from './data/all';
import { ReportingObligationCatalogV2 } from './obligation-catalog';
import { ReportingObligation } from './obligation-v2';
import { declarationDueDate } from './periods';

function copyObligation(id: string): ReportingObligation {
  const file = ALL_REPORTING_OBLIGATION_FILES.find((candidate) => candidate.countryCode === 'IT');
  const found = file?.obligations.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`The Italian reporting file has no obligation "${id}".`);
  return found;
}
const obligation = copyObligation('transport-copy:invoice:international');
const individualObligation = copyObligation('transport-copy:invoice:international-individual');

function operation(overrides: Partial<DeclarationOperation> = {}): DeclarationOperation {
  return {
    kind: 'invoice',
    sellerCountryCode: 'IT',
    buyerType: 'COMPANY',
    buyerCountryCode: 'DE',
    documentIssueDate: '2027-03-01',
    companyProfile: {},
    vatOnCollection: true,
    lineNatures: ['service'],
    ...overrides,
  };
}

describe('the Italian copy obligation', () => {
  it('is in for a sale to a business established in another EU country', () => {
    expect(classifyObligation(obligation, operation()).status).toBe('in');
  });

  it('is in for a sale to a business established outside the EU', () => {
    expect(classifyObligation(obligation, operation({ buyerCountryCode: 'US' })).status).toBe('in');
  });

  it('is out for a domestic sale, which the invoice itself already carries through the SdI', () => {
    expect(classifyObligation(obligation, operation({ buyerCountryCode: 'IT' })).status).toBe('out');
  });

  it('declares no seller condition, so a forfettario is covered like any other seller', () => {
    expect(obligation.sellerConditions).toBeUndefined();
    expect(obligation.applicability?.every((window) => window.when === undefined)).toBe(true);
    expect(
      classifyObligation(obligation, operation({ companyProfile: { vatRegime: 'FORFETTARIO' } })).status,
    ).toBe('in');
  });

  it('covers a credit note correcting a sale to a business established abroad', () => {
    expect(obligation.scope.documentTypes).toEqual(['invoice', 'credit-note']);
    expect(classifyObligation(obligation, operation({ buyerCountryCode: 'FR' })).status).toBe('in');
  });

  it('is out before the SdI became the channel for these operations', () => {
    expect(classifyObligation(obligation, operation({ documentIssueDate: '2022-06-30' })).status).toBe('out');
  });

  it('runs as a provider job on send, and lists both SdI transports as already discharging it', () => {
    expect(obligation.trigger).toBe('sent');
    expect(ReportingObligationCatalogV2.providerChannelId(obligation)).toBe('transport-copy');
    expect(obligation.channels.filter((c) => c.dischargedBy === 'transport').map((c) => c.id)).toEqual([
      'sdi',
      'sdi-pec',
    ]);
    expect(obligation.timing).toMatchObject({
      deadline: { daysAfterTrigger: 12 },
      exceptions: [
        { when: { buyerTaxUnion: 'EU' }, deadline: { monthsAfterTrigger: 1, dayOfMonth: 15 } },
        { when: { onlyLineNature: 'service' }, deadline: { monthsAfterTrigger: 1, dayOfMonth: 15 } },
      ],
    });
  });

  it.each([
    ['a service to an EU business', 'DE', ['service'], '2026-04-15'],
    ['goods to an EU business', 'DE', ['goods'], '2026-04-15'],
    ['unclassified lines to an EU business', 'DE', undefined, '2026-04-15'],
    ['a service to a business outside the EU', 'US', ['service'], '2026-04-15'],
    ['goods exported outside the EU', 'US', ['goods'], '2026-03-14'],
    ['goods and services to a business outside the EU', 'US', ['goods', 'service'], '2026-03-14'],
    ['unclassified lines to a business outside the EU', 'US', undefined, '2026-03-14'],
  ] as const)('gives %s its own deadline (issue #1310)', (_label, buyerCountryCode, natures, due) => {
    const facts = { buyerCountryCode, lineNatures: natures && [...natures] };
    expect(declarationDueDate(obligation.timing, '2026-03-02', facts)).toBe(due);
  });

  it('keeps the 12 days when nothing is known about the operation', () => {
    expect(declarationDueDate(obligation.timing, '2026-03-02')).toBe('2026-03-14');
  });
});

describe('the Italian copy obligation for private buyers abroad', () => {
  const sale = (overrides: Partial<DeclarationOperation> = {}) =>
    operation({ buyerType: 'INDIVIDUAL', companyProfile: { profession: 'OTHER' }, ...overrides });

  it('is in for a private person established abroad, and only this obligation covers it', () => {
    expect(classifyObligation(individualObligation, sale()).status).toBe('in');
    expect(classifyObligation(individualObligation, sale({ buyerCountryCode: 'US' })).status).toBe('in');
    expect(classifyObligation(obligation, sale()).status).toBe('out');
  });

  it('is out for a domestic private buyer and for a business buyer', () => {
    expect(classifyObligation(individualObligation, sale({ buyerCountryCode: 'IT' })).status).toBe('out');
    expect(classifyObligation(individualObligation, sale({ buyerType: 'COMPANY' })).status).toBe('out');
  });

  it('sends nothing for a health professional', () => {
    expect(
      classifyObligation(individualObligation, sale({ companyProfile: { profession: 'HEALTH' } })).status,
    ).toBe('out');
  });

  it('is blocked while the company has not said whether it is a health professional', () => {
    expect(classifyObligation(individualObligation, sale({ companyProfile: {} }))).toMatchObject({
      status: 'undetermined',
      reason: expect.stringContaining('profession'),
    });
  });
});
