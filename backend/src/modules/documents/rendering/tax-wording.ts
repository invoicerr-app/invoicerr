import { defaultTaxSystemRegistry, TaxSystemRegistry } from '../tax/tax-systems/registry';
import { TaxSystemKind } from '../tax/types';

/**
 * The kind of tax the seller's country levies (`taxSystem.kind` in its country file), which decides
 * whether the PDF names the tax "VAT" or "Sales tax". `undefined` for an unknown or unresolved country:
 * the page then keeps its VAT wording, as it always did.
 */
export function sellerTaxKind(
  countryCode: string | undefined,
  registry: TaxSystemRegistry = defaultTaxSystemRegistry,
): TaxSystemKind | undefined {
  if (!countryCode) return undefined;
  return registry.resolve(countryCode)?.taxSystem.kind;
}

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})/;

function calendarDayNumber(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = CALENDAR_DAY.exec(value.trim());
  if (!match) return undefined;
  const epoch = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(epoch) ? undefined : epoch / 86_400_000;
}

/**
 * The payment term printed on the page, in calendar days from `issueDate` to `dueDate` (0 reads "Due on
 * receipt", 30 reads "Net 30"). Compared as the calendar dates the strings state, never through a time
 * zone. `undefined` when either date is missing or unparseable, or when the due date precedes the
 * issue date: no term is printed rather than a wrong one.
 */
export function paymentTermDays(data: Record<string, unknown>): number | undefined {
  const issue = calendarDayNumber(data.issueDate);
  const due = calendarDayNumber(data.dueDate);
  if (issue === undefined || due === undefined || due < issue) return undefined;
  return due - issue;
}
