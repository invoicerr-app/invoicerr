import { ValidationError } from '../descriptors/validate';
import { serverMessage } from '../messages/server-message';

/** `lines[0].quantity`, the shape `validateAgainstDescriptor` gives a refused row value. */
const ROW_KEY = /^([^[]+)\[(\d+)\]\.(.+)$/;

/**
 * A copy of `data` without the values `errors` name, plus one `importWarnings` entry per error. Used
 * only for a deposit received from a platform, which must be recorded with its file whatever it says.
 * A required field that is simply absent has nothing to remove and only gets its warning.
 */
export function withoutRefusedFields(
  data: Record<string, unknown>,
  errors: ValidationError[],
): Record<string, unknown> {
  const kept: Record<string, unknown> = { ...data };
  for (const { key } of errors) {
    const row = ROW_KEY.exec(key);
    if (!row) {
      delete kept[key];
      continue;
    }
    const [, field, index, subField] = row;
    const rows = kept[field];
    if (!Array.isArray(rows)) continue;
    kept[field] = rows.map((value, i) => {
      if (i !== Number(index)) return value;
      const { [subField]: _refused, ...rest } = value as Record<string, unknown>;
      return rest;
    });
  }
  kept.importWarnings = errors.map(({ message }) =>
    serverMessage('documents.messages.receivedInvoices.importFieldRefused', { detail: message }),
  );
  return kept;
}
