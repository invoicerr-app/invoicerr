/**
 * English text for every explanation the server composes and a screen or a PDF shows: tax warnings,
 * line-total warnings, credit warnings, currency-consolidation notes and the legal retention basis.
 *
 * Each entry is a template over `{{name}}` placeholders, the same interpolation syntax the frontend's
 * `t()` uses, so `frontend/src/locales/en/translation.json` holds the exact same strings under the
 * exact same keys. `messages.en.spec.ts` fails when the two drift: the backend needs the text to
 * render a PDF or a CSV, and the frontend needs it to translate, and a warning that says one thing in
 * the app and another in the PDF is worse than an untranslated one.
 *
 * Params are values, never sentences: a statute citation, a rule label or a raw stored rate is data
 * this catalog must not reword.
 */
export const SERVER_MESSAGES_EN = {
  'documents.messages.tax.buyerVatInvalid':
    'Buyer VAT number "{{vatNumber}}" is not syntactically valid for {{country}}, so this buyer is treated as B2C, never a silent B2B.',
  'documents.messages.tax.buyerVatUnverified':
    'Buyer VAT number "{{vatNumber}}" has not been confirmed valid by the tax authority, so this buyer is treated as B2C until it is verified, never a silent B2B.',
  'documents.messages.tax.buyerVatNotChecked':
    'Buyer VAT number "{{vatNumber}}" has no stored verification verdict yet, so this buyer is treated as B2C until it is verified, never a silent B2B.',
  'documents.messages.tax.supplyTypeMissing':
    'Line {{line}} has no declared supply type (goods/services), so it is treated as SERVICES for cross-border VAT purposes; declare it explicitly if this line is actually a delivery of goods.',
  'documents.messages.tax.rateNotInCatalog':
    "Line {{line}}'s chosen VAT rate (\"{{rate}}\") is not one of {{country}}'s known VAT rates, so this cross-border B2C line is taxed in {{country}}, at {{country}}'s own standard rate instead, since there is no known rate on this invoice to honour.",
  'documents.messages.tax.exemptCountryUnsupported':
    'This company is covered by the small-business VAT exemption, but no VAT/GST tax system is known for its own country ({{country}}) in this catalog, so this invoice was left at the rate the user chose, since a small-business VAT exemption is not something this catalog can safely apply for a country with an unknown or non-VAT tax system, guessed either way.',
  'documents.messages.tax.salesTaxStateRateApplied':
    "No sales tax rate was typed on some lines, so the base sales tax rate of {{state}} ({{rate}}%) was applied to them. County, city and district taxes are not included: type the combined rate on each line if the customer's address has local sales tax.",
  'documents.messages.tax.salesTaxLocalRateApplied':
    "No sales tax rate was typed on some lines, so the combined state and local sales tax rate for the customer's address in {{state}} ({{rate}}%) was applied to them, from the Streamlined Sales Tax rate and boundary files. Type the rate on a line if it is exempt or taxed differently.",
  'documents.messages.tax.salesTaxBuyerStateMissing':
    "No sales tax rate was typed on some lines and this client has no state, so no state rate could be applied and those lines carry no sales tax. Set the client's state, or type the rate on each line.",
  'documents.messages.tax.ossStandardRate':
    "This invoice is an intra-Community distance sale taxed in {{country}} (EU One-Stop-Shop, Directive 2006/112/EC art. 33(a)), so {{country}}'s STANDARD VAT rate ({{rate}}%) was applied. {{country}}'s own reduced rates are not modelled here and an invoice line carries nothing that says which products they cover. Check the destination rate yourself if what you are selling is reduced-rated there, or this invoice over-charges the customer.",
  'documents.messages.tax.nonUnionOssStandardRate':
    "This invoice has services to a consumer in {{country}}, taxed there under the non-Union One-Stop-Shop scheme (Directive 2006/112/EC art. 58 and 359), with no VAT rate on the line, so {{country}}'s STANDARD VAT rate ({{rate}}%) was applied. Set the rate on the line if the service is reduced-rated in {{country}}, or this invoice over-charges the customer.",

  'documents.messages.totals.currencyMissing': 'Document currency not found, using the default (2 decimals).',
  'documents.messages.totals.nonNumericQuantity':
    'line {{line}} has a non-numeric quantity (received {{value}}), counted as 1',
  'documents.messages.totals.nonNumericUnitPrice':
    'line {{line}} has a non-numeric unit price (received {{value}}), counted as 0',
  'documents.messages.totals.vatRateMissing': 'line {{line}} has no usable VAT rate, counted in net only',
  'documents.messages.totals.salesTaxRateMissing':
    'line {{line}} has no usable sales tax rate, counted in net only',

  'documents.messages.lineTotals.mismatchNet':
    "Line total mismatch (net / HT): the {{lines}} line(s) sum to {{computed}} but the document states {{stated}}, a difference of {{difference}}, beyond the {{tolerance}} rounding tolerance for this many line(s). Kept as entered: this is the supplier's own document, not recomputed.",
  'documents.messages.lineTotals.mismatchVat':
    "Line total mismatch (VAT): the {{lines}} line(s) sum to {{computed}} but the document states {{stated}}, a difference of {{difference}}, beyond the {{tolerance}} rounding tolerance for this many line(s). Kept as entered: this is the supplier's own document, not recomputed.",
  'documents.messages.lineTotals.mismatchGross':
    "Line total mismatch (gross / TTC): the {{lines}} line(s) sum to {{computed}} but the document states {{stated}}, a difference of {{difference}}, beyond the {{tolerance}} rounding tolerance for this many line(s). Kept as entered: this is the supplier's own document, not recomputed.",

  'documents.messages.credits.currencyUnrecorded':
    'Credit note "{{label}}" has no recorded currency to compare with its invoice\'s own, so the credited amount is taken from the invoice\'s own priced lines as they stand, never converted.',
  'documents.messages.credits.currencyMismatch':
    'Credit note "{{label}}" declares its own currency as {{noteCurrency}}, different from invoice\'s own {{invoiceCurrency}}. The credited amount is always computed from, and expressed in, the invoice\'s own currency; counted as {{invoiceCurrency}}, never converted (there is nothing to convert).',

  'documents.messages.currency.rateUsed': '{{from}}→{{to}} @ {{rate}} ({{source}}, {{date}})',
  'documents.messages.currency.rateMissing':
    'No {{from}}→{{to}} rate is set, so the consolidated total is omitted.',

  'documents.messages.widgets.invoicesCapped':
    'Showing the {{shown}} most recently updated invoices of {{total}}. Use the accounting export for a complete period.',
  'documents.messages.widgets.quotesCapped':
    'Showing the {{shown}} most recently updated quotes of {{total}}.',
  'documents.messages.widgets.expensesCapped':
    'Showing the {{shown}} most recently updated expenses of {{total}}.',
  'documents.messages.widgets.creditNotesCapped':
    'Showing the {{shown}} most recently updated credit notes of {{total}}.',
  'documents.messages.widgets.schedulesPeriodIgnored':
    'The selected period does not apply to this list: it always shows the next scheduled runs, regardless of the active period.',

  'documents.messages.retention.single': '{{rule}}.',
  'documents.messages.retention.longerOf':
    '{{rule}}: the longer of {{count}} obligations that apply simultaneously to the same company: {{rules}}.',
  'documents.messages.retention.longerOfSkipped':
    '{{rule}}: the longer of {{count}} obligations that apply simultaneously to the same company: {{rules}}. ({{skipped}} other declared rule(s) could not be resolved: missing issue date.)',
  'documents.messages.retention.unresolved':
    "{{country}} declares {{count}} retention rule(s) ({{rules}}) but none could be resolved: the document's own issue date is missing or unparseable, and no declared rule here runs from the archiving instant alone.",
  'documents.messages.retention.none':
    'No retention rule declared for this country, so no duration is invented.',
  'documents.messages.retention.noneForCountry':
    'No retention rule declared for {{country}}, so no duration is invented.',

  'documents.messages.clientImport.countryRequired':
    'Country is required (column "country" or "countryCode").',
  'documents.messages.clientImport.unknownCountryCode':
    'Unknown country code: "{{value}}" (column "countryCode").',
  'documents.messages.clientImport.unknownCountry': 'Unknown country: "{{value}}" (column "country").',
  'documents.messages.clientImport.countryMismatch':
    'Country "{{name}}" (column "country") and country code "{{code}}" (column "countryCode") do not match.',
  'documents.messages.clientImport.unknownType':
    'Unknown type: "{{value}}" (column "type", expected COMPANY or INDIVIDUAL).',
  'documents.messages.clientImport.unknownKind':
    'Unknown kind: "{{value}}" (column "kind", expected BUSINESS or GOVERNMENT).',
  'documents.messages.clientImport.unknownBoolean':
    'Unknown value: "{{value}}" (column "isSupplier", expected true or false).',
  'documents.messages.clientImport.retiredCurrency':
    'Retired currency: "{{value}}" (column "currency", expected an ISO 4217 code in force).',
  'documents.messages.clientImport.unknownCurrency':
    'Unknown currency: "{{value}}" (column "currency", expected an ISO 4217 code).',
  'documents.messages.clientImport.invalidDate':
    'Invalid date: "{{value}}" (column "foundedAt", expected YYYY-MM-DD).',
  'documents.messages.clientImport.invalidCalendarDay':
    'Invalid date: "{{value}}" (column "foundedAt") is not a real calendar day.',
  'documents.messages.clientImport.invalidEmail': 'Invalid email address: "{{value}}".',
  'documents.messages.clientImport.firstNameRequired': 'First name is required for individual clients',
  'documents.messages.clientImport.lastNameRequired': 'Last name is required for individual clients',
  'documents.messages.clientImport.companyNameRequired': 'Company name is required for company clients',
  'documents.messages.clientImport.identifierRequired': '{{label}} is required',
  'documents.messages.clientImport.invalidIdentifier':
    'Invalid {{label}} ({{scheme}}): expected {{expected}}; received "{{value}}".',
  'documents.messages.clientImport.invalidCustomFields': 'Invalid custom field data',
  'documents.messages.clientImport.invalidPostalCode':
    'Invalid postal code "{{value}}" for {{country}} (expected like {{example}}).',
  'documents.messages.clientImport.unknownState':
    'Unknown state "{{value}}" for {{country}} (expected a two-letter code like {{example}}).',
  'documents.messages.clientImport.other': 'This row was refused: {{detail}}',

  'documents.messages.receivedInvoices.alreadyReceived':
    'This exact file has already been received. Uploading it again is refused as a duplicate.',
  'documents.messages.receivedInvoices.importFieldRefused':
    '{{detail}} The field was left empty: check it against the original file.',
  'documents.messages.receivedInvoices.unknownDocumentType':
    'The file states document type {{code}}, which is not a known invoice or credit note code. Choose the document type and save.',

  'documents.messages.widgets.draftNoNumber': 'Draft, no number yet',
} as const;

export type ServerMessageKey = keyof typeof SERVER_MESSAGES_EN;
