/**
 * The SAF-T (PT) document type of a document type, read from the seller country's `codeLists`
 * (`ptSaftDocumentType`). Throws `UnmappedCodeError` when the country declares none.
 */
import { lookupIn, UnmappedCodeError } from '../code-lists/lookup';
import { defaultComposedCountryCatalog } from '../countries/registry';

export function saftDocumentTypeFor(typeId: string, countryCode: string): string {
  const codeLists = defaultComposedCountryCatalog.get(countryCode)?.codeLists;
  if (!codeLists) {
    throw new UnmappedCodeError(`No code lists are declared for ${countryCode}.`);
  }
  return lookupIn(codeLists, 'ptSaftDocumentType', { typeId }).code;
}
