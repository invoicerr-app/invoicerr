/** Shared by the period declaration specs: a test-only obligation and the documents of one month. */
import { ReportingObligation } from '../obligation-v2';
import { AggregationDocument, PeriodSource } from './aggregate';

const legal = { kind: 'legal' as const, sourceText: 'Test fixture', sourceCheckedAt: '2026-11-13' };

export function fixtureObligation(overrides: Partial<ReportingObligation> = {}): ReportingObligation {
  return {
    id: 'fixture:summary',
    authority: { countryCode: 'ZZ' },
    kind: 'summary',
    trigger: 'period-end',
    scope: { documentTypes: ['invoice', 'credit-note'] },
    legalBasis: { provenance: legal },
    timing: { period: 'month' },
    channels: [{ dischargedBy: 'export', id: 'generic-csv', unit: 'period' }],
    aggregation: {
      groupBy: ['buyerVatId', 'supplyKind'],
      amountField: 'net',
      currency: 'EUR',
      rounding: { to: 'major', method: 'half-up' },
      due: { monthsAfterPeriodEnd: 1, dayOfMonth: 25 },
    },
    ...overrides,
  };
}

export function line(nature: 'goods' | 'service' | undefined, netMinor: number) {
  return {
    nature,
    netMinor,
    vatMinor: Math.round(netMinor * 0.2),
    grossMinor: netMinor + Math.round(netMinor * 0.2),
  };
}

/** Two invoices and one credit note, all in the fixture obligation's currency. */
export function monthDocuments(): AggregationDocument[] {
  return [
    {
      documentId: 'inv-1',
      label: 'INV-1',
      sign: 1,
      currency: 'EUR',
      buyerVatId: 'BUYER-A',
      lines: [line('goods', 10050), line('service', 2000)],
    },
    {
      documentId: 'inv-2',
      label: 'INV-2',
      sign: 1,
      currency: 'EUR',
      buyerVatId: 'BUYER-B',
      lines: [line('goods', 5000)],
    },
    {
      documentId: 'cn-1',
      label: 'CN-1',
      sign: -1,
      currency: 'EUR',
      buyerVatId: 'BUYER-A',
      lines: [line('goods', 3000)],
    },
  ];
}

export function monthSource(extra: AggregationDocument[] = []): PeriodSource {
  return { documents: [...monthDocuments(), ...extra], undetermined: [] };
}
