/**
 * When a per-document declaration is due. An obligation's `timing.deadline` is counted from the date
 * of its trigger (the issue, send or payment date of the document it declares), either as a number
 * of days or as a day of a later calendar month, and an exception can replace it for the operations
 * it names. This file turns those rules, a trigger date and the operation into one calendar date, and
 * nothing else: it reads no clock, no database and no country, so the same inputs give the same date.
 *
 * A period-based obligation (`timing.period`) and an obligation with no timing have no per-document
 * due date: the answer is `undefined`, never a guessed date. Dates are plain `YYYY-MM-DD` calendar
 * days, computed in UTC so a server's time zone never moves a deadline by a day.
 */
import { taxUnionOf } from '../tax/classification';
import { DeclarationOperation } from './classify';
import { isDateOnly } from './date-only';
import { ObligationDeadlineCondition, ObligationTiming } from './obligation-v2';

export class InvalidTriggerDateError extends Error {}

function parseDateOnly(value: string): Date {
  if (!isDateOnly(value)) {
    throw new InvalidTriggerDateError(`"${value}" is not a calendar date in the YYYY-MM-DD form.`);
  }
  return new Date(`${value}T00:00:00Z`);
}

type DeadlineFacts = Pick<DeclarationOperation, 'buyerCountryCode' | 'lineNatures'>;

/** An unknown fact never matches, which leaves the default deadline. */
function conditionHolds(when: ObligationDeadlineCondition, facts: DeadlineFacts): boolean {
  if (
    when.buyerTaxUnion !== undefined &&
    (!facts.buyerCountryCode || taxUnionOf(facts.buyerCountryCode) !== when.buyerTaxUnion)
  ) {
    return false;
  }
  if (when.onlyLineNature !== undefined) {
    const natures = facts.lineNatures;
    if (!natures?.length || !natures.every((nature) => nature === when.onlyLineNature)) return false;
  }
  return true;
}

/** The date a per-document declaration triggered on `triggerDate` must be filed by, inclusive. */
export function declarationDueDate(
  timing: ObligationTiming | undefined,
  triggerDate: string,
  facts?: DeadlineFacts,
): string | undefined {
  if (!timing || !('deadline' in timing)) return undefined;
  const trigger = parseDateOnly(triggerDate);
  const exception = facts && timing.exceptions?.find((entry) => conditionHolds(entry.when, facts));
  const deadline = exception?.deadline ?? timing.deadline;
  if ('daysAfterTrigger' in deadline) {
    trigger.setUTCDate(trigger.getUTCDate() + deadline.daysAfterTrigger);
    return trigger.toISOString().slice(0, 10);
  }
  // `dayOfMonth` is at most 28 (enforced at load by `obligation-v2.ts`), so the target day exists in
  // every month and Date.UTC never rolls it over into the month after.
  const due = new Date(
    Date.UTC(
      trigger.getUTCFullYear(),
      trigger.getUTCMonth() + deadline.monthsAfterTrigger,
      deadline.dayOfMonth,
    ),
  );
  return due.toISOString().slice(0, 10);
}
