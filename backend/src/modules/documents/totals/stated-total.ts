import { toMinor } from '@/utils/financial';

import { DocumentTypeDescriptor } from '../descriptors/types';

/** The gross stated on the record itself (`DocumentTypeDescriptor.statedTotalField`), in minor units.
 *  Null when the type declares no such field or the record leaves it empty. */
export function statedGrossMinor(
  descriptor: DocumentTypeDescriptor,
  data: Record<string, unknown>,
): number | null {
  if (!descriptor.statedTotalField) return null;
  const value = data[descriptor.statedTotalField];
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return toMinor(value, typeof data.currency === 'string' && data.currency ? data.currency : 'EUR');
}
