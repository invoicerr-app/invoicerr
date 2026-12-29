import type { DocumentInstanceResult } from '../actions/action-registry';
import type { DocumentTypeDescriptor } from '../descriptors/types';
import { totalsRuleOf } from '../totals/compute-totals';
import { resolveSettlementTotals } from '../totals/document-totals-view';
import { statedGrossMinor } from '../totals/stated-total';
import { computeSettlement } from './compute-settlement';
import { resolveCreditsForDocument, toSettlementCreditInputs } from './credits';
import { listPayments, toSettlementPaymentInputs } from './payments';

export async function loadDocumentSettlement(
  companyId: string,
  descriptor: DocumentTypeDescriptor,
  instance: DocumentInstanceResult,
) {
  const data = instance.data as Record<string, unknown>;
  // Issue #487: a quote with options settles against its accepted option (common lines included),
  // never the sum of every option; with none accepted there is no balance to compute and this
  // refuses with 409 (`resolveSettlementTotals`'s own header says who can reach that).
  const totals = resolveSettlementTotals(
    descriptor.id,
    descriptor,
    data,
    instance.acceptedOption,
    instance.displayNumber ?? instance.id,
    totalsRuleOf(instance),
  );
  const payments = await listPayments(companyId, instance.id);
  const { credits, warnings } = await resolveCreditsForDocument(
    companyId,
    descriptor.id,
    instance.id,
    descriptor,
    data,
    totalsRuleOf(instance),
  );
  // `toSettlementPaymentInputs`, never the raw `payments` array directly:
  // since a payment can now be recorded in a currency other than the document's own (converted at
  // record time — settlement/convert-payment.ts), `computeSettlement` must read each payment's
  // `documentAmountMinor` (already in the document's own currency), not its own `amountMinor`
  // (the amount actually received, possibly in a different currency's minor units).
  const statedMinor = statedGrossMinor(descriptor, data);
  const computed = computeSettlement(
    statedMinor ?? totals.grossMinor,
    toSettlementPaymentInputs(payments),
    toSettlementCreditInputs(credits),
  );
  // A type that records its issuer's total, with neither that total nor a line, has an unknown amount:
  // nothing says it is settled.
  const totalUnknown = !!descriptor.statedTotalField && statedMinor === null && totals.lines.length === 0;
  const settlement = totalUnknown ? { ...computed, settled: false, excessMinor: 0 } : computed;
  return { totals, payments, credits, warnings, settlement };
}
