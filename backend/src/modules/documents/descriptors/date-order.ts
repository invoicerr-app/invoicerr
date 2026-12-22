import { ValidationError } from './validate';
import { DocumentFieldDescriptor } from './types';

// A stored date may be a full ISO timestamp (recurring copies): only its calendar day is compared.
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(T|$)/;

function calendarDay(value: unknown): string | undefined {
  return typeof value === 'string' && ISO_DAY.test(value) ? value.slice(0, 10) : undefined;
}

/**
 * A document whose due date falls before its issue date is refused, not stored. ISO calendar days
 * compare correctly as plain strings, so no Date parsing (and no time zone) is involved. Applies to
 * any type declaring both fields: an invoice's payment deadline and a quote's validity alike.
 *
 * Dates carried over unchanged from `existingData` are accepted: an already stored document must still
 * be able to receive a payment or move through its lifecycle.
 */
export function dateOrderErrors(
  fields: DocumentFieldDescriptor[],
  data: Record<string, unknown>,
  existingData?: Record<string, unknown>,
): ValidationError[] {
  const dueField = fields.find((field) => field.key === 'dueDate');
  const issueField = fields.find((field) => field.key === 'issueDate');
  if (!dueField || !issueField) return [];

  const dueDate = calendarDay(data.dueDate);
  const issueDate = calendarDay(data.issueDate);
  if (!dueDate || !issueDate || dueDate >= issueDate) return [];

  const unchanged =
    calendarDay(existingData?.dueDate) === dueDate && calendarDay(existingData?.issueDate) === issueDate;
  if (unchanged) return [];

  return [{ key: 'dueDate', message: `"${dueField.label}" cannot be before "${issueField.label}".` }];
}
