import { fromMinor, toMinor } from '@/utils/financial';

import { DocumentTypeDescriptor } from '../descriptors/types';

/** `data` with every line's money value rounded to the currency: what a document under `linePriceRoundedFirst` prints. */
export function withRoundedUnitPrices(
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const currency = typeof data.currency === 'string' && data.currency ? data.currency : 'EUR';
  const printed = { ...data };
  for (const field of descriptor.fields) {
    const rows = data[field.key];
    if (field.kind !== 'array' || !Array.isArray(rows)) continue;
    const moneyKeys = (field.fields ?? []).filter((sub) => sub.kind === 'money').map((sub) => sub.key);
    printed[field.key] = (rows as Record<string, unknown>[]).map((row) => {
      const rounded = { ...row };
      for (const key of moneyKeys) {
        const value = row[key];
        if (typeof value === 'number') rounded[key] = fromMinor(toMinor(value, currency), currency);
      }
      return rounded;
    });
  }
  return printed;
}
