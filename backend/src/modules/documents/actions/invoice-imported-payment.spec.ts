/**
 * "record-payment" on an imported invoice: the tool it came from may already have declared the
 * payment, so nothing is recorded, let alone sent, until that question is answered.
 */
import { vi, type Mock } from 'vitest';

import { BadRequestException } from '@nestjs/common';

import * as persistence from '../persistence';
import * as onDocumentEvent from '../reporting/on-document-event';
import { DECLARATION_ANSWER_REQUIRED_CODE } from '../reporting/report-job';
import * as settlementCredits from '../settlement/credits';
import * as settlementPayments from '../settlement/payments';
import { TransportRegistry } from '../transports/transport-registry';
import { ActionRegistry } from './action-registry';
import { registerInvoiceActions } from './invoice-actions';

vi.mock('../persistence');
vi.mock('../reporting/on-document-event');
vi.mock('../settlement/credits');
vi.mock('../settlement/payments');

const invoice = (status: string) => ({
  id: 'doc-1',
  typeId: 'invoice',
  status,
  data: {
    currency: 'EUR',
    lines: [{ description: 'Consulting', quantity: 1, unit: 'unit', unitPrice: 100, vatRate: '20' }],
  },
});

function recordOn(status: string, params: Record<string, unknown> = {}) {
  (persistence.findOwnedDocument as Mock).mockResolvedValue(invoice(status));
  const registry = new ActionRegistry();
  registerInvoiceActions(registry, {
    transportRegistry: new TransportRegistry(),
    queueDispatcher: { enqueueAction: vi.fn(), enqueueReport: vi.fn() },
  });
  return registry.resolve('invoice', 'record-payment')!({
    companyId: 'company-1',
    typeId: 'invoice',
    documentId: 'doc-1',
    data: {},
    params: { amount: 120, currency: 'EUR', paidAt: '2026-10-05', ...params },
  });
}

const reportedInput = () => (onDocumentEvent.reportOnDocumentEvent as Mock).mock.calls[0][0];

describe('"record-payment" on an imported invoice', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    (onDocumentEvent.wouldDeclarePayment as Mock).mockResolvedValue(true);
    (settlementCredits.resolveCreditsForDocument as Mock).mockResolvedValue({ credits: [] });
    (settlementCredits.toSettlementCreditInputs as Mock).mockReturnValue([]);
    (settlementPayments.recordPayment as Mock).mockResolvedValue({
      id: 'payment-1',
      documentAmountMinor: 12000,
      paidAt: new Date('2026-10-05'),
    });
    (settlementPayments.listPayments as Mock).mockResolvedValue([]);
    (settlementPayments.toSettlementPaymentInputs as Mock).mockReturnValue([]);
  });

  it('records and sends nothing when a reportable payment comes without the answer', async () => {
    const error = await recordOn('imported').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: DECLARATION_ANSWER_REQUIRED_CODE,
    });
    expect(settlementPayments.recordPayment).not.toHaveBeenCalled();
    expect(onDocumentEvent.reportOnDocumentEvent).not.toHaveBeenCalled();
  });

  it.each([true, false])('records the payment and passes on the answer "%s"', async (alreadyDeclared) => {
    await recordOn('imported', { alreadyDeclared });

    expect(settlementPayments.recordPayment).toHaveBeenCalledTimes(1);
    expect(reportedInput().alreadyDeclared).toBe(alreadyDeclared);
  });

  it('asks nothing when the payment would not be declared', async () => {
    (onDocumentEvent.wouldDeclarePayment as Mock).mockResolvedValue(false);

    await recordOn('imported');

    expect(settlementPayments.recordPayment).toHaveBeenCalledTimes(1);
    expect(reportedInput().answerMissing).toBe(true);
  });

  it('records nothing when it cannot tell whether the payment would be declared', async () => {
    (onDocumentEvent.wouldDeclarePayment as Mock).mockRejectedValue(new Error('database down'));

    await expect(recordOn('imported')).rejects.toThrow('database down');
    expect(settlementPayments.recordPayment).not.toHaveBeenCalled();
  });

  it('refuses an answer that is not true or false', async () => {
    const refused = recordOn('imported', { alreadyDeclared: 'yes' });

    await expect(refused).rejects.toBeInstanceOf(BadRequestException);
    expect(settlementPayments.recordPayment).not.toHaveBeenCalled();
  });

  // An invoice issued here cannot have been declared elsewhere: the answer must not silence it.
  it('neither asks about nor listens to the answer on an invoice issued here', async () => {
    await recordOn('sent', { alreadyDeclared: true });

    expect(onDocumentEvent.wouldDeclarePayment).not.toHaveBeenCalled();
    expect(reportedInput().alreadyDeclared).toBeUndefined();
  });
});
