import { buildQuoteDescriptor } from '../descriptors/quote.descriptor';
import { resolveInvoiceableLines } from '../options/quote-options';
import { withRoundedUnitPrices } from '../totals/round-unit-prices';
import { ActionRegistry } from './action-registry';
import { createDraftInvoiceFromQuote } from './quote-to-invoice';

const QUOTE_DESCRIPTOR = buildQuoteDescriptor();

/**
 * Implements the quote's "convert-to-invoice" action — declared on quote.descriptor.ts since the
 * type's own inception, deliberately left unregistered until now (see quote-actions.ts's own comment
 * on why: it was the live case documents.service.spec.ts used to prove a declared-but-unimplemented
 * action is BLOCKED, not silently ignored). That role passed to the invoice's "record-payment" next,
 * then to "export-accounting" once "record-payment" was itself implemented (see
 * invoice.descriptor.ts, documents.service.invoice.spec.ts) — this file is what made
 * "convert-to-invoice" stop needing to play it in the first place.
 *
 * Creates a brand-new INVOICE draft from the quote's current data, and records the link back with the
 * multi-target `origin` reference (invoice.descriptor.ts) — `{ entity: 'quote', id: quote.id }`, not
 * a bare id, which is exactly the shape that field needed multi-target 'reference' support for
 * (types.ts's MultiTargetReferenceValue).
 *
 * The actual "load the quote, guard it, persist a new draft invoice, return the envelope" skeleton
 * now lives in quote-to-invoice.ts, shared with "request-deposit" (request-deposit.ts) — see that
 * file's own header for why it was worth extracting the day a second caller needed it. This file is
 * left with only what is genuinely its OWN: which fields the new invoice's `data` actually gets.
 *
 * What is carried over, and what is not:
 *  - `client`, `currency`, `notes`: copied verbatim - both descriptors give these fields the exact
 *    same kind and meaning (see invoice.descriptor.ts's header comment), so there is nothing to
 *    translate.
 *  - `lines`: issue #373 ("quotes with options") - NOT always copied verbatim any more. See
 *    `options/quote-options.ts#resolveInvoiceableLines`, the ONE place that decides which lines a
 *    conversion may use: a quote with fewer than two options still copies every line, `option` tag
 *    stripped, byte-for-byte today's behavior; a quote with 2+ options copies ONLY the accepted one's
 *    lines (refusing with a 409 if none has been accepted yet - "signed"/"accepted" are the only two
 *    statuses this action is available from besides "draft"/"sent", and the refusal is exactly what
 *    stops a "draft"/"sent" multi-option quote from being converted before a choice exists).
 *    Under `linePriceRoundedFirst` the unit prices are copied rounded to the currency, as the quote
 *    prints them: the invoice does not carry that rule, so this keeps the quote's total.
 *  - `issueDate`: set to TODAY, not the quote's own issue date — the invoice is issued the day it is
 *    actually raised, which is the moment this handler runs, not whenever the quote happened to be
 *    written.
 *  - `dueDate`: the invoice date plus the company's default term, or its country's when the company
 *    has none (quote-to-invoice.ts#withDefaultDueDate). Never the quote's own due date, which is a
 *    validity window, not a payment deadline.
 *
 * Bypasses validateAgainstDescriptor for the CREATED invoice on purpose: DocumentsService.runAction
 * only ever validates `payload.data` against the ACTING type's own descriptor (here, the quote's) —
 * a handler that persists a DIFFERENT type's instance, as this one does, was never going to be
 * validated against the target's rules by that mechanism, and duplicate-extension.ts already
 * established that a freshly-created draft is allowed to need finishing before it can be acted on
 * again (any later action against it DOES validate against the invoice descriptor as normal).
 */
export function registerConvertToInvoiceAction(registry: ActionRegistry): void {
  registry.register('quote', 'convert-to-invoice', ({ companyId, documentId }) =>
    createDraftInvoiceFromQuote(
      companyId,
      documentId,
      'convert',
      (quote, quoteData) => {
        const priced = quote.linePriceRoundedFirst
          ? withRoundedUnitPrices(QUOTE_DESCRIPTOR, quoteData)
          : quoteData;
        return {
          client: quoteData.client,
          issueDate: new Date().toISOString().slice(0, 10),
          currency: quoteData.currency,
          notes: quoteData.notes,
          lines: resolveInvoiceableLines(priced, quote.acceptedOption, quote.displayNumber ?? quote.id),
          origin: { entity: 'quote', id: quote.id },
        };
      },
      (quote, invoice) => `Invoice ${invoice.id} created from quote ${quote.id}.`,
    ),
  );
}
