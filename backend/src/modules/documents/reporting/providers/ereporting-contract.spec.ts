/**
 * Replays the same document against every e-reporting adapter behind the French PA provider and
 * asserts the same journal shape: a delivered declaration carries a non-empty platform reference, and
 * a platform whose e-reporting API is unconfirmed ends blocked with a reason, never delivered.
 */
import { describe, expect, it, vi } from 'vitest';

import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';
import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import {
  BILLIT_PROVIDER_ID,
  INVOPOP_PROVIDER_ID,
  IOPOLE_PROVIDER_ID,
  PDP_PROVIDER_ID,
} from '../../transports/provider-ids';
import { DeclaredInvoice, DeclaredPayment } from '../declaration-provider';
import { EReportingAdapter } from '../ereporting-adapter';
import { buildBillitEReportingAdapter } from './billit-ereporting-adapter';
import { buildTestDeclaredInvoice } from './ereporting-test-fixtures';
import { buildSuperPdpEReportingAdapter } from './superpdp-ereporting-adapter';
import { buildUnsupportedEReportingAdapter } from './unsupported-ereporting-adapter';

const document: DeclaredInvoice = buildTestDeclaredInvoice({
  documentId: 'doc-1',
  number: 'INV-2026-0001',
  issueDate: '2027-10-01',
  description: 'Service',
});

const payment: DeclaredPayment = {
  documentId: 'doc-1',
  paymentId: 'pay-1',
  paidAt: '2027-10-05',
  currency: 'EUR',
  amount: 120,
  invoice: document,
  subtotals: [{ vatRatePercent: 20, taxableAmount: 100, vatAmount: 20 }],
};

function connected(config: Record<string, unknown>): ChannelCredentialsService {
  return { resolveActive: vi.fn().mockResolvedValue({ config }) } as unknown as ChannelCredentialsService;
}

const delivering: { name: string; adapter: EReportingAdapter }[] = [
  {
    name: 'superpdp',
    adapter: buildSuperPdpEReportingAdapter({
      channelCredentials: connected({
        baseUrl: 'https://api.superpdp.tech',
        clientId: 'id',
        clientSecret: 's',
      }),
      buildClient: () =>
        ({
          createB2cTransactions: vi.fn().mockResolvedValue([{ id: 11 }]),
          createB2cPayments: vi.fn().mockResolvedValue([{ id: 12 }]),
        }) as never,
    }),
  },
  {
    name: 'billit',
    adapter: buildBillitEReportingAdapter({
      channelCredentials: connected({
        baseUrl: 'https://api.sandbox.billit.be/v1',
        apiKey: 'k',
        partyId: '1',
      }),
      buildClient: () =>
        ({
          postOrder: vi.fn().mockResolvedValue(21),
          findOrdersByNumber: vi.fn().mockResolvedValue([{ OrderID: 21, OrderNumber: document.number }]),
          postOrderPayment: vi.fn().mockResolvedValue(''),
        }) as never,
    }),
  },
];

const blocked: { name: string; adapter: EReportingAdapter }[] = [
  { name: 'iopole', adapter: buildUnsupportedEReportingAdapter(IOPOLE_PROVIDER_ID, 'Iopole reason') },
  { name: 'invopop', adapter: buildUnsupportedEReportingAdapter(INVOPOP_PROVIDER_ID, 'Invopop reason') },
];

describe('e-reporting adapter contract', () => {
  it('uses the transport ids of the operators it serves', () => {
    const ids = delivering.map((entry) => entry.adapter.transportId);
    expect(ids).toEqual([PDP_PROVIDER_ID, BILLIT_PROVIDER_ID]);
  });

  describe.each(delivering)('$name', ({ adapter }) => {
    it('journals a transaction with a non-empty platform reference', async () => {
      const result = await adapter.declareTransaction('company-1', document);
      expect(result).toMatchObject({ statusCode: 'SUBMITTED', referenceKind: 'platform' });
      expect(result.authorityId).not.toBe('');
      expect(result.observedAt).toBeInstanceOf(Date);
    });

    it('journals a payment with a non-empty platform reference', async () => {
      const result = await adapter.declarePayment('company-1', payment);
      expect(result).toMatchObject({ statusCode: 'SUBMITTED', referenceKind: 'platform' });
      expect(result.authorityId).not.toBe('');
    });
  });

  describe.each(blocked)('$name', ({ adapter }) => {
    it('is blocked with its reason, never delivered', async () => {
      const transaction = adapter.declareTransaction('company-1', document);
      await expect(transaction).rejects.toBeInstanceOf(ChannelNotConnectedError);
      const paid = adapter.declarePayment('company-1', payment);
      await expect(paid).rejects.toBeInstanceOf(ChannelNotConnectedError);
      expect(adapter.unsupportedReason).toBeTruthy();
    });
  });
});
