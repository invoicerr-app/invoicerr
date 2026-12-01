/**
 * Minimal reprise of the removed compliance engine's own `SupplyType` (`compliance/types.ts` at the
 * `avant-refonte-documents` reference) — only the two values `business-process.ts` consumes survive
 * here.
 *
 * NOW FED BY REAL DATA: the trunk `invoice.descriptor.ts` still has no "line nature" field — it is the
 * FR country OVERLAY (`countries/data/fr.json (section "countryFields")`) that adds a `supplyType` subfield (kind 'select',
 * values 'GOODS'/'SERVICES', OPTIONAL) to `lines`, exactly the two values of this type — never an `if`
 * inside `invoice.descriptor.ts` itself, which stays country-blind. See `countries/data/fr.json (section "countryFields")`'s
 * own header for the choice made (option a: a line-level subfield rather than a single document field)
 * and `formats/shared-build.ts#extractLines` for where the raw value (an arbitrary string typed on the
 * client side) is narrowed onto this strict type — any other value is treated as absent, never guessed.
 */
export type SupplyType = 'GOODS' | 'SERVICES';

/** A row's raw `supplyType`, resolved to the strict `SupplyType` union or `undefined` for anything
 *  else (unset, or any other string) - never a guess. Fed only by the FR `country-fields/` overlay's
 *  own `lines[].supplyType` today (see `business-process.ts`'s header); a document type/country with
 *  no such subfield leaves every row's `data.lines[i].supplyType` `undefined`, which is exactly the
 *  "nothing declared" case `frenchBusinessProcessCode` already documents as resolving to 'M1'. The
 *  tax engine's wider `SupplyType` (tax/types.ts, with 'DIGITAL') accepts this narrow one as is. */
export function extractSupplyType(value: unknown): SupplyType | undefined {
  return value === 'GOODS' || value === 'SERVICES' ? value : undefined;
}
