/**
 * The per-company VIEW of a document type's FIELDS — the field-level analogue of
 * documents.service.ts's own action-level `policyBlockedReason` annotation. A descriptor
 * (descriptors/*.descriptor.ts) stays pure, country-agnostic data forever; this is the ONE place a
 * company's resolved country is allowed to shape what its fields look like, and it does so in
 * exactly two ways:
 *
 *  1. The country FIELD OVERLAY (country-fields/) — add, modify, or remove a field outright. Empty
 *     for a country with no overlay file, which leaves the trunk fields UNCHANGED (see
 *     apply-overlay.ts's own header on "unchanged values, never the same object").
 *  2. The VAT RATE CATALOG (vat-rates/) — any field marked `usesVatRateCatalog` gets its `options`
 *     filled from the catalog for this company's country, or, when no catalog is known at all, an
 *     honest notice instead of a dead, option-less control (see field-kinds.ts's 'select' validator
 *     and the frontend's SelectField for the two matching halves of this same escape hatch).
 *
 * Both are additive/replacing transformations over a FRESH clone — nothing here ever mutates the
 * `fields` a descriptor was registered with. `countryCode` may be undefined (an unresolved country,
 * e.g. a company whose country name doesn't map to an ISO code) — both catalogs are already required
 * to answer "nothing known" for that case rather than throw, so this function simply passes it
 * through as an empty string, which neither catalog will ever have an entry for.
 */
import { CountryFieldOverlayCatalog } from '../country-fields/registry';
import { applyFieldOverlay } from '../country-fields/apply-overlay';
import { sellerTaxKind } from '../rendering/tax-wording';
import { VatRateCatalog, vatRateFieldOptions } from '../vat-rates/registry';
import { DocumentFieldDescriptor } from './types';

const NO_VAT_CATALOG_HELP_TEXT =
  "No known VAT rate list for this company's country. Enter the applicable rate manually.";
export const NO_VAT_CATALOG_HELP_TEXT_KEY = 'documents.fieldHelp.noVatRateCatalog';

/**
 * Recursively finds every field with `usesVatRateCatalog: true` — including one nested inside an
 * 'array' field's own `fields` (the invoice's `lines.vatRate` is the only one today) — and fills its
 * `options`/`helpText` in place. MUTATES `fields`: only ever call this on a fresh clone (see
 * `applyCompanyFieldView` below, the only caller), never on a descriptor's own shared fields.
 */
function applyVatRateCatalogOptions(
  fields: DocumentFieldDescriptor[],
  countryCode: string,
  catalog: VatRateCatalog,
): void {
  for (const field of fields) {
    if (field.kind === 'select' && field.usesVatRateCatalog) {
      const resolution = vatRateFieldOptions(catalog, countryCode);
      field.options = resolution.options;
      field.legacyOptions = resolution.legacyOptions;
      if (!resolution.known) {
        field.helpText = NO_VAT_CATALOG_HELP_TEXT;
        field.helpTextKey = NO_VAT_CATALOG_HELP_TEXT_KEY;
      }
    }
    if (field.kind === 'array' && field.fields) {
      applyVatRateCatalogOptions(field.fields, countryCode, catalog);
    }
  }
}

/** Wording of a sales tax country, for every document type: no field may still say VAT. */
const SALES_TAX_LINE_FIELDS: Record<string, Partial<DocumentFieldDescriptor>> = {
  vatRate: {
    label: 'Sales tax rate',
    labelKey: 'documents.fields.salesTax.rate.label',
    helpText: 'The sales tax rate that applies to this line.',
    helpTextKey: 'documents.fields.salesTax.rate.defaultHelpText',
  },
  discountPercent: {
    helpText: 'Percentage discount applied to this line, before tax.',
    helpTextKey: 'documents.fields.salesTax.discount.helpText',
  },
};

/** Only an invoice resolves a blank rate (to the buyer's state rate, when it is issued), so only there
 *  may the rate be left out. */
const SALES_TAX_INVOICE_RATE: Partial<DocumentFieldDescriptor> = {
  helpText: "Leave blank to apply the buyer's state rate.",
  helpTextKey: 'documents.fields.salesTax.rate.helpText',
  required: false,
};

/** On a received invoice the company is the buyer: the figures are the supplier's. */
const SALES_TAX_RECEIVED_FIELDS: Record<string, Partial<DocumentFieldDescriptor>> = {
  netAmount: {
    label: 'Net amount (excl. sales tax)',
    labelKey: 'documents.fields.salesTax.received.netAmount',
  },
  vatAmount: { label: 'Sales tax amount', labelKey: 'documents.fields.salesTax.received.taxAmount' },
  grossAmount: {
    label: 'Gross amount (incl. sales tax)',
    labelKey: 'documents.fields.salesTax.received.grossAmount',
  },
};

const SALES_TAX_RECEIVED_LINE_FIELDS: Record<string, Partial<DocumentFieldDescriptor>> = {
  unitPrice: {
    label: 'Unit price (excl. sales tax)',
    labelKey: 'documents.fields.salesTax.received.unitPrice.label',
    helpText: "The line's own unit price excluding sales tax, as printed on the supplier's document.",
    helpTextKey: 'documents.fields.salesTax.received.unitPrice.helpText',
  },
  vatRate: {
    helpText: 'The sales tax rate the supplier applied to this line, any value.',
    helpTextKey: 'documents.fields.salesTax.received.rateHelpText',
  },
};

function applySalesTaxFields(typeId: string, fields: DocumentFieldDescriptor[]): void {
  const received = typeId === 'received-invoice';
  for (const field of fields) {
    if (received) Object.assign(field, SALES_TAX_RECEIVED_FIELDS[field.key]);
    if (field.kind !== 'array' || !field.fields) continue;
    for (const lineField of field.fields) {
      Object.assign(lineField, SALES_TAX_LINE_FIELDS[lineField.key]);
      if (received) Object.assign(lineField, SALES_TAX_RECEIVED_LINE_FIELDS[lineField.key]);
      const mayBeBlank = typeId === 'invoice' && lineField.key === 'vatRate';
      if (mayBeBlank) Object.assign(lineField, SALES_TAX_INVOICE_RATE);
    }
  }
}

export interface CompanyFieldViewParams {
  typeId: string;
  fields: DocumentFieldDescriptor[];
  /** The active company's resolved ISO 3166-1 alpha-2 country code, or undefined when it could not
   *  be resolved at all (see country-policy/country-policy.ts's `resolveCompanyCountryCode`). */
  countryCode: string | undefined;
  fieldOverlayCatalog: CountryFieldOverlayCatalog;
  vatRateCatalog: VatRateCatalog;
}

/**
 * Builds the fields a specific company should actually see/submit for `typeId` — see this file's
 * header for the two transformations, applied in this order (the overlay decides the SHAPE first;
 * the VAT-catalog pass then fills in dynamic, per-company DATA on whatever shape came out of it,
 * including a field an overlay itself just added).
 */
export function applyCompanyFieldView(params: CompanyFieldViewParams): DocumentFieldDescriptor[] {
  const countryCode = (params.countryCode ?? '').toUpperCase();
  const operations = countryCode ? params.fieldOverlayCatalog.operationsFor(countryCode, params.typeId) : [];
  const fields = applyFieldOverlay(params.fields, operations);
  applyVatRateCatalogOptions(fields, countryCode, params.vatRateCatalog);
  if (sellerTaxKind(countryCode) === 'SALES_TAX') applySalesTaxFields(params.typeId, fields);
  return fields;
}
