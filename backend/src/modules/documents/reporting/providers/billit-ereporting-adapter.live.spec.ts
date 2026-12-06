/**
 * REAL round-trip against the Billit sandbox e-reporting path, gated so CI never pretends it ran.
 *
 *   BILLIT_LIVE=1 BILLIT_API_BASE=... BILLIT_API_KEY=... BILLIT_PARTY_ID=... \
 *     npx vitest run billit-ereporting-adapter.live --no-file-parallelism
 *
 * Needs a sandbox company whose France e-reporting is activated in the Billit interface. Skipped in
 * every checkout without those credentials: only this file may claim a real B2C transaction landed.
 */
import { expect, it } from 'vitest';

import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';
import { liveDescribe } from '../../transports/live-gate';
import { DeclaredInvoice, DeclaredPayment } from '../declaration-provider';
import { buildBillitEReportingAdapter } from './billit-ereporting-adapter';

const describeLive = liveDescribe('BILLIT_LIVE', ['BILLIT_API_BASE', 'BILLIT_API_KEY', 'BILLIT_PARTY_ID']);

function liveCredentials(): ChannelCredentialsService {
  return {
    resolveActive: async () => ({
      providerId: 'billit',
      channel: 'PDP',
      environment: 'SANDBOX',
      config: {
        baseUrl: process.env.BILLIT_API_BASE,
        apiKey: process.env.BILLIT_API_KEY,
        partyId: process.env.BILLIT_PARTY_ID,
      },
      isActive: true,
    }),
  } as unknown as ChannelCredentialsService;
}

function invoice(): DeclaredInvoice {
  const stamp = Date.now();
  return {
    documentId: `live-doc-${stamp}`,
    typeId: 'invoice',
    number: `LIVE-${stamp}`,
    issueDate: new Date().toISOString().slice(0, 10),
    currency: 'EUR',
    seller: {
      name: 'Invoicerr Live Seller',
      countryCode: 'FR',
      vatNumber: undefined,
      legalId: undefined,
      address: '1 rue de la Paix',
      city: 'Paris',
      postalCode: '75002',
    },
    buyer: {
      name: 'Private Buyer',
      countryCode: 'FR',
      vatNumber: undefined,
      legalId: undefined,
      address: '2 rue de la Paix',
      city: 'Paris',
      postalCode: '75002',
    },
    lines: [
      {
        description: 'Live service',
        quantity: 1,
        unitPrice: 100,
        vatRatePercent: 20,
        netAmount: 100,
        vatAmount: 20,
        grossAmount: 120,
      },
    ],
    lineNatures: ['service'],
    netTotal: 100,
    vatTotal: 20,
    grossTotal: 120,
  };
}

describeLive('Billit e-reporting live round-trip', () => {
  it('declares a B2C transaction then its payment, each with a platform reference', async () => {
    const adapter = buildBillitEReportingAdapter({ channelCredentials: liveCredentials() });
    const declared = invoice();

    const transaction = await adapter.declareTransaction('live-company', declared);
    expect(transaction.authorityId).toBeTruthy();
    expect(transaction.referenceKind).toBe('platform');

    const payment = await adapter.declarePayment('live-company', {
      documentId: declared.documentId,
      paymentId: 'live-payment-1',
      paidAt: declared.issueDate,
      currency: 'EUR',
      amount: 120,
      invoice: declared,
      subtotals: [{ vatRatePercent: 20, taxableAmount: 100, vatAmount: 20 }],
    } satisfies DeclaredPayment);
    expect(payment.authorityId).toBeTruthy();
    expect(payment.referenceKind).toBe('platform');
  });
});
