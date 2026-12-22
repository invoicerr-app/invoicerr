import { ValidationError } from './validate';
import { DocumentFieldDescriptor } from './types';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A document whose due date falls before its issue date is refused, not stored. ISO calendar days
 * compare correctly as plain strings, so no Date parsing (and no time zone) is involved. Applies to
 * any type declaring both fields: an invoice's payment deadline and a quote's validity alike.
 */
export function dateOrderErrors(
  fields: DocumentFieldDescriptor[],
  data: Record<string, unknown>,
): ValidationError[] {
  const dueField = fields.find((field) => field.key === 'dueDate');
  const issueField = fields.find((field) => field.key === 'issueDate');
  if (!dueField || !issueField) return [];

  const dueDate = data.dueDate;
  const issueDate = data.issueDate;
  if (typeof dueDate !== 'string' || typeof issueDate !== 'string') return [];
  if (!ISO_DAY.test(dueDate) || !ISO_DAY.test(issueDate)) return [];
  if (dueDate >= issueDate) return [];

  return [{ key: 'dueDate', message: `"${dueField.label}" cannot be before "${issueField.label}".` }];
}
