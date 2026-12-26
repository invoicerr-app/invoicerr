import { BUILT_IN_PAYMENT_METHODS } from '../payment-methods/built-in';
import { CURRENCY_OPTIONS } from './document-lines';
import { DocumentFieldDescriptor } from './types';

/**
 * The "record-payment" params shared by every document type that records a `DocumentPayment`
 * (invoice.descriptor.ts for money a client sent, received-invoice.descriptor.ts for money sent to a
 * supplier). One declaration, so the two payment dialogs cannot drift apart.
 */

/**
 * "record-payment"'s own `method` options - generated from `payment-methods/built-in.ts`'s own list,
 * never hand-typed here: before this, this array WAS the whole payment-method vocabulary (four bare
 * strings, "product labels... carrying no fiscal meaning" - see `method` in `RECORD_PAYMENT_PARAMS`
 * just below), which is exactly the defect `payment-methods/` replaces. Now it is a VIEW over that
 * module's own registry - adding a SIXTH method (payment-methods/built-in.ts) grows this list for
 * free, with no edit needed here. `bank_transfer`/`cash` keep the exact ids the old hardcoded list
 * used - see built-in.ts's own header on why an EXISTING `DocumentPayment.method` of either still
 * resolves correctly with no migration of its own data. Not COMPANY-scoped (unlike `vatRate`'s own
 * `usesVatRateCatalog` options - vat-rates/): a payment method is never a country fact, so every
 * company sees the exact same five options, regardless of which ones it has actually enabled in its
 * own payment-methods screen - recording how a client ACTUALLY paid is a bookkeeping fact, not
 * conditioned on what this company currently advertises accepting.
 */
export const PAYMENT_METHOD_OPTIONS = BUILT_IN_PAYMENT_METHODS.map((method) => ({
  value: method.id,
  label: method.label,
}));

/**
 * "record-payment"'s own params - the exact same field vocabulary the document's own `fields` use
 * (see `DocumentActionDescriptor.params`'s comment in types.ts), never a second, bespoke shape.
 *
 *  - `amount`/`currency`: a 'money' field paired with a 'select' sibling via `currencyField`, the
 *    identical pattern the invoice's own `lines[].unitPrice` already uses for `currency` - except
 *    here the sibling is another PARAM (`currency`), not a document field, because a payment's own
 *    dialog has no access to the document's `data` at all (a separate namespace - see
 *    actions/action-registry.ts's `ActionContext`). `currency` is defaulted to the invoice's own
 *    currency by a params-defaults resolver (invoice-actions.ts, the same mechanism "send"'s
 *    `recipient` pre-fill already uses for the quote) - a user recording a payment never has to think
 *    about it in the ordinary case, but a value CAN still be picked here that differs from the
 *    invoice's own, which is exactly what the handler checks for and refuses (no conversion - that
 *    belongs to a separate feature, not this one).
 *  - `paidAt`: defaults to TODAY via the same params-defaults resolver, editable for a payment
 *    received earlier and only just being recorded.
 *  - `method`: "how the customer says they paid" - useful for a bookkeeper skimming a list, carrying
 *    no fiscal meaning of its own (a legally mandated mention is chosen by COUNTRY, never by payment
 *    method - mentions/ never reads this). Its `options` (`PAYMENT_METHOD_OPTIONS`, above) are now a
 *    VIEW over `payment-methods/built-in.ts`'s own typed registry rather than four hand-typed strings
 *    - see that constant's own header for the full "why" and what migrating from the old, bare-string
 *    vocabulary means for a `DocumentPayment` row already on file. Still Optional: a payment can be
 *    recorded before its method is known or worth naming.
 *  - `note`: free text, optional, for whatever context doesn't fit the fields above (a reference
 *    number, "paid by the client's accountant directly", ...).
 */
export const RECORD_PAYMENT_PARAMS: DocumentFieldDescriptor[] = [
  {
    key: 'amount',
    kind: 'money',
    label: 'Amount',
    required: true,
    currencyField: 'currency',
  },
  {
    key: 'currency',
    kind: 'select',
    label: 'Currency',
    required: true,
    options: CURRENCY_OPTIONS,
    isCurrency: true,
  },
  {
    key: 'paidAt',
    kind: 'date',
    label: 'Paid at',
    required: true,
  },
  {
    key: 'method',
    kind: 'select',
    label: 'Method',
    required: false,
    options: PAYMENT_METHOD_OPTIONS,
  },
  {
    key: 'note',
    kind: 'text',
    label: 'Note',
    required: false,
  },
];
