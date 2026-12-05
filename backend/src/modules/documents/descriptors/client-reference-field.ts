import { DocumentFieldDescriptor } from './types';

/**
 * "client reference / PO number", shared by invoice.descriptor.ts and quote.descriptor.ts: a free-text slot
 * for the BUYER's own internal reference (their purchase order, a file/dossier number): quasi-universal on a
 * competitor's quote/invoice form, and required in practice by most B2G/B2B buyers for their OWN
 * reconciliation, even though nothing in French or EU law forces a seller to carry it. Deliberately NOT
 * `notes` (free text already exists and nobody types a PO number into it in practice - the whole point is a
 * field a buyer's accounts-payable system can find at a FIXED key) and deliberately NOT the same key as the
 * DE country-fields overlay's own `buyerReference` (countries/data/de.json (section "countryFields")): that
 * field is wired into a REAL compliance mechanism these descriptors must not touch - EN 16931's BT-10 on the
 * CII/UBL export (`formats/shared-build.ts`), XRechnung's BR-DE-15, Peppol's PEPPOL-EN16931-R003, and
 * Germany's/France's own B2G required-field rules (`b2g-routing/data/*.json`) all read `data.buyerReference`
 * specifically. Reusing that key here would either silently feed a user-typed convenience note into a legal
 * EN 16931 field it was never vetted for, or - worse - collide outright: `country-fields/apply-overlay.ts`'s
 * own `add` operation THROWS when a key it is about to add already exists on the trunk descriptor, so a DE
 * company would get a hard 500 building its OWN invoice form the moment this field's key matched.
 * `clientReference` stays a distinct, purely product-level fact: universal, optional, carrying no legal
 * citation and touching no format/transport/B2G mechanism at all - see `hideWhenEmpty` for why it degrades
 * to invisible rather than a permanent empty placeholder.
 *
 * Each descriptor spreads its own copy (`{ ...CLIENT_REFERENCE_FIELD }`), so a country-fields overlay
 * that patches one document type's field never reaches the other's.
 */
export const CLIENT_REFERENCE_FIELD: DocumentFieldDescriptor = {
  key: 'clientReference',
  kind: 'text',
  label: 'Client reference / PO number',
  required: false,
  helpText: "The buyer's own reference for this document: their purchase order or file number.",
  hideWhenEmpty: true,
};
