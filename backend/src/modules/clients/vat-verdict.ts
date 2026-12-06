import type { VatValidationResult } from '../documents/tax/vat-validation';

/**
 * The `PartyIdentifier` verdict columns a VAT check writes. Shared by the client form
 * (`clients.service.ts`) and the CSV import (`import/client-import.service.ts`), so both persist a
 * verdict in the same shape.
 */

/** A number that fails its own syntax check: INVALID, never sent to VIES. */
export function syntaxInvalidVerdict(now: Date) {
  return { validationStatus: 'INVALID', validatedAt: now, validationSource: 'syntax-check' } as const;
}

/** A VIES (or equivalent) answer, as stored. */
export function vatVerdictData(result: VatValidationResult) {
  return { validationStatus: result.status, validatedAt: result.checkedAt, validationSource: result.source };
}
