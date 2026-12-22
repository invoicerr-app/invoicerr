import {
  SUGGESTED_UNIT_CODES,
  SUGGESTED_UNIT_LABELS,
  SuggestedUnitCode,
} from '../../formats/semantic/unit-code';
import { TaxSystemKind } from '../../tax/types';
import { RenderLanguage } from './supported-languages';

/**
 * The render layer's OWN chrome vocabulary — the handful of words `rendering/render-html.ts` prints
 * around the document's DATA (a status line, the totals section, a boolean's Yes/No, …), as opposed to
 * `DocumentTypeDescriptor.label`/`field.label`/`option.label`, which stay untranslated by design (see
 * `descriptors/types.ts`'s own comment: "plain data, not an i18n key — a plugin can name its type in
 * any language"). Translating THOSE would mean inventing a translation catalog for content a
 * third-party plugin author could write in any language to begin with, which is a different, larger
 * problem than this feature solves; this dictionary only ever covers strings this render layer itself
 * authored, in `render-html.ts` and nowhere else.
 *
 * This is a THIRD place, distinct from both:
 *  - the per-locale `translation.json` files under `frontend/src/locales` (`t()`), which only ever
 *    reach the SPA screen — no code path from a PDF/email render ever imports i18next or reads them;
 *  - the country-mandated wordings in `mentions/data/*.json` and each country's `localizedMentions`
 *    section in `countries/data/*.json`, which are statutory text selected by COUNTRY, never by this recipient
 *    language (see those files' own headers — this dictionary must never be reached for by anything
 *    that resolves a mention).
 *
 * `Record<RenderLanguage, PdfChromeStrings>`, not `Partial`: the compiler requires every field for
 * every one of the six supported languages, so there is no "supported language, missing chrome string"
 * state — the missing-translation POLICY below only ever applies to content this dictionary does not
 * cover (an unsupported language entirely, handled by `resolveRecipientLanguage` before this module is
 * ever consulted; or a document type's own email defaults, see `email-defaults.ts`).
 */
export interface PdfChromeStrings {
  status: string;
  date: string;
  totals: string;
  net: string;
  /** "VAT {ratePercent}% on {base}" — a full phrase, not a template, so word order can differ per
   *  language (French/Italian/Portuguese put the preposition before the base amount, same as English;
   *  German instead reads "USt. 20% auf {base}" — same shape here, kept as one function rather than a
   *  `{rate}%/{on}/{base}` triple so a future language is never tempted to reorder three independent
   *  strings incorrectly). Callers pass ALREADY-ESCAPED values (see `render-html.ts`), so this
   *  function only ever arranges its own trusted words around them. */
  vatOn(ratePercent: string, base: string): string;
  /** "Sales tax {ratePercent}% on {base}", printed instead of `vatOn` when the seller's country levies
   *  a sales tax rather than a VAT (its country file's `taxSystem.kind`, see `withTaxWording` below).
   *  Same argument rules as `vatOn`. */
  salesTaxOn(ratePercent: string, base: string): string;
  /** The line-table column header printed instead of `lineColumnLabels.vatRate` in that same case. */
  salesTaxRate: string;
  /** Label of the payment-term line in the header ("Payment terms: Net 30"). */
  paymentTerms: string;
  /** A payment term of `days` calendar days after the issue date, `days` already formatted. */
  netDays(days: string): string;
  /** A payment term of zero days: the due date is the issue date. */
  dueOnReceipt: string;
  total: string;
  yes: string;
  no: string;
  /** Display text, in this language, of each stored value a field's `suggestedValues` offers. */
  suggestedValueLabels: Readonly<Record<string, string>>;
  draftNoNumberYet: string;
  /** Shown INSTEAD of `draftNoNumberYet` for a numbered document that has none - issue #471: a
   *  document issued before its type declared `numbering` at all (a legacy credit note) must never
   *  be numbered retroactively (see `numbering.onlyFrom`'s own header, backend
   *  `descriptors/types.ts`) - this is what `render-html.ts` prints for it instead, a distinct
   *  string from "draft, no number yet" since the two mean different things. */
  issuedWithoutNumber: string;
  scanToPaySepa: string;
  /** Heading of the "Payment methods" section — see `render-html.ts`'s own `paymentMethods` input and
   *  `descriptors/types.ts#usesPaymentMethods`. Each METHOD's own `label` (below the heading) stays
   *  untranslated, the same "plain data" convention every descriptor label already holds — only this
   *  section's heading is this render layer's OWN chrome. */
  paymentMethodsHeading: string;
  /** Heading of the block naming the payee and its address, printed when the seller's country file
   *  declares `mentions.remitTo`. */
  remitTo: string;
  /** Heading of the "additional fields" section (custom fields) —
   *  see `render-html.ts`'s own `customFields` input. Each definition's own `label` stays untranslated
   *  (plain data, a company's own wording), only this section's heading is this render layer's OWN
   *  chrome. */
  customFieldsHeading: string;
  /** Issue #373 ("quotes with options") - the badge printed next to the accepted option's own
   *  heading, once a choice has been recorded (`render-html.ts`'s option-groups block). Never shown
   *  before an option is accepted, and never shown at all for a 0/1-option document. */
  acceptedOptionBadge: string;
  /** Issue #373 follow-up ("common lines") - the heading of the group listing every line nobody
   *  tagged with an `option` at all ("Setup fee"), on a quote with 2+ options - see
   *  `render-html.ts`'s own `optionGroups.groups[].isCommon`. Never shown for a 0/1-option document,
   *  or for one where every line IS tagged. */
  commonToAllOptionsHeading: string;
  /** Issue #373 follow-up ("no meaningless common total") - the gross-row LABEL a real option's own
   *  totals block uses INSTEAD of the plain `total` above, whenever a common (untagged) group exists
   *  alongside it: the figure is unchanged (still that option's own tagged lines PLUS the common
   *  ones, `computeQuoteOptionTotals`'s own merge), only the label says so, since the common group
   *  itself no longer prints any total of its own for a reader to trace the inclusion back to - see
   *  `render-html.ts#renderOptionGroupsField`'s own header. */
  totalIncludingCommonLines: string;
  /** Issue #507 - "Corrects invoice {number} of {date}", the header line of a LINKED credit note
   *  (`render-html.ts`'s own `correctedInvoice` input). A full phrase for the same word-order reason
   *  as `vatOn`; callers pass already-escaped values. */
  correctsInvoice(number: string, date: string): string;
  /** Issue #517: "VAT in EUR" (a LABEL, no amount, same "label span / amount span" split
   *  `vatOn` above already uses), the row heading for the converted VAT figure printed under the
   *  ordinary totals block on an invoice whose seller country requires it (FR/PL/IT today,
   *  `documents/vat-currency/`), when the invoice's own currency is NOT already that country's
   *  national one. `currency` is the NATIONAL currency's own ISO code (EUR/PLN), never the
   *  invoice's own. */
  vatInNationalCurrency(currency: string): string;
  /** Issue #517: Italy only (`VatCurrencyRule.taxableAmountRequiredOnInvoice`), the row heading
   *  for the converted taxable (net) amount, printed alongside `vatInNationalCurrency` above for a
   *  seller whose country requires BOTH figures converted, never just the VAT one. */
  taxableInNationalCurrency(currency: string): string;
  /** Issue #517: "Exchange rate: {rate} ({date})", printed once under whichever of the two rows
   *  above are shown, naming the frozen rate and the date it was published for
   *  (`DocumentInstance.vatNationalCurrencyRateAsOf`), never the invoice's own issue date, since
   *  the two can differ (a weekend/holiday issue date resolves to the last published business day
   *  before/on it). */
  exchangeRate(rate: string, date: string): string;
  /** Label of a party identifier whose own country's catalog does not name it. */
  identifierLabels: Readonly<Record<string, string>>;
  /** Printed in place of a value the seller's country requires on this invoice. */
  identifierMissing: string;
  /** Column headers of the standard document line (`descriptors/document-lines.ts`), by subfield key.
   *  Read through `lineColumnHeader` below, never directly: only a column still carrying that file's
   *  own English label is translated (#797). */
  lineColumnLabels: Readonly<Record<LineColumnKey, string>>;
  /** Headings a shipped document type prints (its title and its field labels), keyed by the English
   *  label its descriptor declares. Read through `documentHeading` below, never directly. */
  headingLabels: Readonly<Record<HeadingLabel, string>>;
  /** The status line's value, keyed by stored status id. Empty in English, which prints the id as it
   *  always has. Read through `documentStatus` below. */
  statusLabels: Readonly<Partial<Record<string, string>>>;
}

/** Subfield keys of the standard document line whose header this render layer translates. */
export type LineColumnKey =
  | 'description'
  | 'quantity'
  | 'unit'
  | 'unitPrice'
  | 'vatRate'
  | 'discountPercent'
  | 'date'
  | 'option';

/** English labels of the shipped document types and of the fields they print as headings. */
export const HEADING_LABELS = [
  'Invoice',
  'Quote',
  'Credit note',
  'Purchase order',
  'Goods receipt',
  'Received invoice',
  'Expense',
  'Client',
  'Supplier',
  'Linked supplier',
  'Origin document',
  'Corrects invoice',
  'Date',
  'Due date',
  'Issue date',
  'Expected delivery date',
  'Receipt date',
  'Currency',
  'Notes',
  'Lines',
  'Reason',
  'Corrected lines',
  'Reference',
  "Supplier's invoice number",
  'Net amount (excl. VAT)',
  'VAT amount',
  'Gross amount (incl. VAT)',
  'Description',
  'Amount',
  'Category',
  'Receipt',
  'Distance (km)',
  'Rate per km',
] as const;
export type HeadingLabel = (typeof HEADING_LABELS)[number];

type StringTuple<N extends number, R extends string[] = []> = R['length'] extends N
  ? R
  : StringTuple<N, [...R, string]>;
type UnitLabelList = Readonly<StringTuple<(typeof SUGGESTED_UNIT_CODES)['length']>>;

/** Labels in `SUGGESTED_UNIT_CODES` order; the tuple type refuses a list with an entry missing or extra. */
const unitLabels = (labels: UnitLabelList): Record<SuggestedUnitCode, string> =>
  Object.fromEntries(SUGGESTED_UNIT_CODES.map((code, index) => [code, labels[index]])) as Record<
    SuggestedUnitCode,
    string
  >;

const SHIPPED_TYPE_IDS: ReadonlySet<string> = new Set([
  'invoice',
  'quote',
  'credit-note',
  'purchase-order',
  'goods-receipt',
  'received-invoice',
  'expense',
]);

const EN: PdfChromeStrings = {
  status: 'Status',
  date: 'Date',
  totals: 'Totals',
  net: 'Net',
  vatOn: (ratePercent, base) => `VAT ${ratePercent}% on ${base}`,
  salesTaxOn: (ratePercent, base) => `Sales tax ${ratePercent}% on ${base}`,
  salesTaxRate: 'Sales tax rate',
  paymentTerms: 'Payment terms',
  netDays: (days) => `Net ${days}`,
  dueOnReceipt: 'Due on receipt',
  total: 'Total',
  yes: 'Yes',
  no: 'No',
  suggestedValueLabels: SUGGESTED_UNIT_LABELS,
  draftNoNumberYet: 'Draft — no number yet',
  issuedWithoutNumber: 'Issued without a number',
  scanToPaySepa: 'Scan to pay (SEPA)',
  paymentMethodsHeading: 'Payment methods',
  remitTo: 'Remit to',
  customFieldsHeading: 'Additional fields',
  acceptedOptionBadge: 'Accepted',
  commonToAllOptionsHeading: 'Common to all options',
  totalIncludingCommonLines: 'Total (including common lines)',
  correctsInvoice: (number, date) => `Corrects invoice ${number} of ${date}`,
  vatInNationalCurrency: (currency) => `VAT in ${currency}`,
  taxableInNationalCurrency: (currency) => `Taxable amount in ${currency}`,
  exchangeRate: (rate, date) => `Exchange rate: ${rate} (${date})`,
  identifierLabels: { VAT: 'VAT number', LEGAL_ID: 'Registration number' },
  identifierMissing: 'missing',
  lineColumnLabels: {
    description: 'Designation',
    quantity: 'Quantity',
    unit: 'Unit',
    unitPrice: 'Unit price',
    vatRate: 'VAT rate',
    discountPercent: 'Discount %',
    date: 'Work date',
    option: 'Option',
  },
  headingLabels: Object.fromEntries(HEADING_LABELS.map((label) => [label, label])) as Record<
    HeadingLabel,
    string
  >,
  statusLabels: {},
};

const FR: PdfChromeStrings = {
  status: 'Statut',
  date: 'Date',
  totals: 'Totaux',
  net: 'Net',
  vatOn: (ratePercent, base) => `TVA ${ratePercent}% sur ${base}`,
  salesTaxOn: (ratePercent, base) => `Taxe de vente ${ratePercent}% sur ${base}`,
  salesTaxRate: 'Taux de taxe de vente',
  paymentTerms: 'Conditions de paiement',
  netDays: (days) => `Net ${days} jours`,
  dueOnReceipt: 'Payable à réception',
  total: 'Total',
  yes: 'Oui',
  no: 'Non',
  suggestedValueLabels: unitLabels([
    'Pièce',
    'Unité',
    'Heure',
    'Jour',
    'Semaine',
    'Mois',
    'Année',
    'Kilogramme',
    'Gramme',
    'Litre',
    'Mètre',
    'Kilomètre',
    'Lot',
    'Boîte',
  ]),
  draftNoNumberYet: 'Brouillon — pas encore de numéro',
  issuedWithoutNumber: 'Émis sans numéro',
  scanToPaySepa: 'Scannez pour payer (SEPA)',
  paymentMethodsHeading: 'Moyens de paiement',
  remitTo: "Paiement à l'ordre de",
  customFieldsHeading: 'Champs supplémentaires',
  acceptedOptionBadge: 'Accepté',
  commonToAllOptionsHeading: 'Commun à toutes les options',
  totalIncludingCommonLines: 'Total (lignes communes incluses)',
  correctsInvoice: (number, date) => `Rectifie la facture ${number} du ${date}`,
  vatInNationalCurrency: (currency) => `TVA en ${currency}`,
  taxableInNationalCurrency: (currency) => `Base imposable en ${currency}`,
  exchangeRate: (rate, date) => `Taux de change : ${rate} (${date})`,
  identifierLabels: { VAT: 'N° de TVA', LEGAL_ID: "N° d'immatriculation" },
  identifierMissing: 'manquant',
  lineColumnLabels: {
    description: 'Désignation',
    quantity: 'Quantité',
    unit: 'Unité',
    unitPrice: 'Prix unitaire',
    vatRate: 'Taux de TVA',
    discountPercent: 'Remise %',
    date: "Date d'exécution",
    option: 'Option',
  },
  headingLabels: {
    Invoice: 'Facture',
    Quote: 'Devis',
    'Credit note': 'Avoir',
    'Purchase order': 'Bon de commande',
    'Goods receipt': 'Bon de réception',
    'Received invoice': 'Facture reçue',
    Expense: 'Dépense',
    Client: 'Client',
    Supplier: 'Fournisseur',
    'Linked supplier': 'Fournisseur lié',
    'Origin document': "Document d'origine",
    'Corrects invoice': 'Facture rectifiée',
    Date: 'Date',
    'Due date': "Date d'échéance",
    'Issue date': "Date d'émission",
    'Expected delivery date': 'Date de livraison prévue',
    'Receipt date': 'Date de réception',
    Currency: 'Devise',
    Notes: 'Notes',
    Lines: 'Lignes',
    Reason: 'Motif',
    'Corrected lines': 'Lignes rectifiées',
    Reference: 'Référence',
    "Supplier's invoice number": 'Numéro de facture du fournisseur',
    'Net amount (excl. VAT)': 'Montant net (HT)',
    'VAT amount': 'Montant de la TVA',
    'Gross amount (incl. VAT)': 'Montant brut (TTC)',
    Description: 'Description',
    Amount: 'Montant',
    Category: 'Catégorie',
    Receipt: 'Justificatif',
    'Distance (km)': 'Distance (km)',
    'Rate per km': 'Taux par km',
  },
  statusLabels: {
    draft: 'brouillon',
    validated: 'validé',
    sending: 'envoi en cours',
    sent: 'envoyé',
    send_failed: "échec d'envoi",
    cancelled: 'annulé',
    imported: 'importé',
    signed: 'signé',
    accepted: 'accepté',
    refused: 'refusé',
    recorded: 'enregistré',
    received: 'reçu',
    approved: 'approuvé',
    rejected: 'rejeté',
  },
};

const IT: PdfChromeStrings = {
  status: 'Stato',
  date: 'Data',
  totals: 'Totali',
  net: 'Netto',
  vatOn: (ratePercent, base) => `IVA ${ratePercent}% su ${base}`,
  salesTaxOn: (ratePercent, base) => `Imposta sulle vendite ${ratePercent}% su ${base}`,
  salesTaxRate: 'Aliquota imposta sulle vendite',
  paymentTerms: 'Termini di pagamento',
  netDays: (days) => `${days} giorni netti`,
  dueOnReceipt: 'Pagamento alla ricezione',
  total: 'Totale',
  yes: 'Sì',
  no: 'No',
  suggestedValueLabels: unitLabels([
    'Pezzo',
    'Unità',
    'Ora',
    'Giorno',
    'Settimana',
    'Mese',
    'Anno',
    'Chilogrammo',
    'Grammo',
    'Litro',
    'Metro',
    'Chilometro',
    'Set',
    'Scatola',
  ]),
  draftNoNumberYet: 'Bozza — numero non ancora assegnato',
  issuedWithoutNumber: 'Emesso senza numero',
  scanToPaySepa: 'Scansiona per pagare (SEPA)',
  paymentMethodsHeading: 'Metodi di pagamento',
  remitTo: 'Pagamento a favore di',
  customFieldsHeading: 'Campi aggiuntivi',
  acceptedOptionBadge: 'Accettata',
  commonToAllOptionsHeading: 'Comune a tutte le opzioni',
  totalIncludingCommonLines: 'Totale (righe comuni incluse)',
  correctsInvoice: (number, date) => `Rettifica la fattura ${number} del ${date}`,
  vatInNationalCurrency: (currency) => `IVA in ${currency}`,
  taxableInNationalCurrency: (currency) => `Imponibile in ${currency}`,
  exchangeRate: (rate, date) => `Tasso di cambio: ${rate} (${date})`,
  identifierLabels: { VAT: 'Numero di partita IVA', LEGAL_ID: 'Numero di registrazione' },
  identifierMissing: 'mancante',
  lineColumnLabels: {
    description: 'Descrizione',
    quantity: 'Quantità',
    unit: 'Unità',
    unitPrice: 'Prezzo unitario',
    vatRate: 'Aliquota IVA',
    discountPercent: 'Sconto %',
    date: 'Data della prestazione',
    option: 'Opzione',
  },
  headingLabels: {
    Invoice: 'Fattura',
    Quote: 'Preventivo',
    'Credit note': 'Nota di credito',
    'Purchase order': 'Ordine di acquisto',
    'Goods receipt': 'Entrata merci',
    'Received invoice': 'Fattura ricevuta',
    Expense: 'Spesa',
    Client: 'Cliente',
    Supplier: 'Fornitore',
    'Linked supplier': 'Fornitore collegato',
    'Origin document': 'Documento di origine',
    'Corrects invoice': 'Fattura rettificata',
    Date: 'Data',
    'Due date': 'Data di scadenza',
    'Issue date': 'Data di emissione',
    'Expected delivery date': 'Data di consegna prevista',
    'Receipt date': 'Data di ricevimento',
    Currency: 'Valuta',
    Notes: 'Note',
    Lines: 'Righe',
    Reason: 'Motivo',
    'Corrected lines': 'Righe rettificate',
    Reference: 'Riferimento',
    "Supplier's invoice number": 'Numero fattura del fornitore',
    'Net amount (excl. VAT)': 'Importo netto (IVA esclusa)',
    'VAT amount': 'Importo IVA',
    'Gross amount (incl. VAT)': 'Importo lordo (IVA inclusa)',
    Description: 'Descrizione',
    Amount: 'Importo',
    Category: 'Categoria',
    Receipt: 'Ricevuta',
    'Distance (km)': 'Distanza (km)',
    'Rate per km': 'Tariffa al km',
  },
  statusLabels: {
    draft: 'bozza',
    validated: 'convalidato',
    sending: 'invio in corso',
    sent: 'inviato',
    send_failed: 'invio non riuscito',
    cancelled: 'annullato',
    imported: 'importato',
    signed: 'firmato',
    accepted: 'accettato',
    refused: 'rifiutato',
    recorded: 'registrato',
    received: 'ricevuto',
    approved: 'approvato',
    rejected: 'respinto',
  },
};

const PL: PdfChromeStrings = {
  status: 'Status',
  date: 'Data',
  totals: 'Podsumowanie',
  net: 'Netto',
  vatOn: (ratePercent, base) => `VAT ${ratePercent}% od ${base}`,
  salesTaxOn: (ratePercent, base) => `Podatek od sprzedaży ${ratePercent}% od ${base}`,
  salesTaxRate: 'Stawka podatku od sprzedaży',
  paymentTerms: 'Termin płatności',
  netDays: (days) => `${days} dni netto`,
  dueOnReceipt: 'Płatne przy odbiorze',
  total: 'Razem',
  yes: 'Tak',
  no: 'Nie',
  suggestedValueLabels: unitLabels([
    'Sztuka',
    'Jednostka',
    'Godzina',
    'Dzień',
    'Tydzień',
    'Miesiąc',
    'Rok',
    'Kilogram',
    'Gram',
    'Litr',
    'Metr',
    'Kilometr',
    'Zestaw',
    'Pudełko',
  ]),
  draftNoNumberYet: 'Wersja robocza — brak numeru',
  issuedWithoutNumber: 'Wystawiono bez numeru',
  scanToPaySepa: 'Zeskanuj, aby zapłacić (SEPA)',
  paymentMethodsHeading: 'Metody płatności',
  remitTo: 'Płatność na rzecz',
  customFieldsHeading: 'Dodatkowe pola',
  acceptedOptionBadge: 'Zaakceptowano',
  commonToAllOptionsHeading: 'Wspólne dla wszystkich opcji',
  totalIncludingCommonLines: 'Razem (z pozycjami wspólnymi)',
  correctsInvoice: (number, date) => `Koryguje fakturę ${number} z dnia ${date}`,
  vatInNationalCurrency: (currency) => `VAT w ${currency}`,
  taxableInNationalCurrency: (currency) => `Podstawa opodatkowania w ${currency}`,
  exchangeRate: (rate, date) => `Kurs wymiany: ${rate} (${date})`,
  identifierLabels: { VAT: 'Numer VAT', LEGAL_ID: 'Numer rejestrowy' },
  identifierMissing: 'brak',
  lineColumnLabels: {
    description: 'Nazwa',
    quantity: 'Ilość',
    unit: 'Jednostka',
    unitPrice: 'Cena jednostkowa',
    vatRate: 'Stawka VAT',
    discountPercent: 'Rabat %',
    date: 'Data wykonania',
    option: 'Opcja',
  },
  headingLabels: {
    Invoice: 'Faktura',
    Quote: 'Oferta',
    'Credit note': 'Faktura korygująca',
    'Purchase order': 'Zamówienie zakupu',
    'Goods receipt': 'Przyjęcie towaru',
    'Received invoice': 'Otrzymana faktura',
    Expense: 'Wydatek',
    Client: 'Klient',
    Supplier: 'Dostawca',
    'Linked supplier': 'Powiązany dostawca',
    'Origin document': 'Dokument źródłowy',
    'Corrects invoice': 'Korygowana faktura',
    Date: 'Data',
    'Due date': 'Termin płatności',
    'Issue date': 'Data wystawienia',
    'Expected delivery date': 'Przewidywana data dostawy',
    'Receipt date': 'Data przyjęcia',
    Currency: 'Waluta',
    Notes: 'Uwagi',
    Lines: 'Pozycje',
    Reason: 'Przyczyna',
    'Corrected lines': 'Korygowane pozycje',
    Reference: 'Numer referencyjny',
    "Supplier's invoice number": 'Numer faktury dostawcy',
    'Net amount (excl. VAT)': 'Kwota netto (bez VAT)',
    'VAT amount': 'Kwota VAT',
    'Gross amount (incl. VAT)': 'Kwota brutto (z VAT)',
    Description: 'Opis',
    Amount: 'Kwota',
    Category: 'Kategoria',
    Receipt: 'Paragon',
    'Distance (km)': 'Odległość (km)',
    'Rate per km': 'Stawka za km',
  },
  statusLabels: {
    draft: 'wersja robocza',
    validated: 'zatwierdzony',
    sending: 'wysyłanie',
    sent: 'wysłany',
    send_failed: 'błąd wysyłki',
    cancelled: 'anulowany',
    imported: 'zaimportowany',
    signed: 'podpisany',
    accepted: 'zaakceptowany',
    refused: 'odrzucony przez klienta',
    recorded: 'zarejestrowany',
    received: 'otrzymany',
    approved: 'zatwierdzony',
    rejected: 'odrzucony',
  },
};

const DE: PdfChromeStrings = {
  status: 'Status',
  date: 'Datum',
  totals: 'Summe',
  net: 'Netto',
  vatOn: (ratePercent, base) => `USt. ${ratePercent}% auf ${base}`,
  salesTaxOn: (ratePercent, base) => `Verkaufssteuer ${ratePercent}% auf ${base}`,
  salesTaxRate: 'Verkaufssteuersatz',
  paymentTerms: 'Zahlungsbedingungen',
  netDays: (days) => `${days} Tage netto`,
  dueOnReceipt: 'Zahlbar bei Erhalt',
  total: 'Gesamt',
  yes: 'Ja',
  no: 'Nein',
  suggestedValueLabels: unitLabels([
    'Stück',
    'Einheit',
    'Stunde',
    'Tag',
    'Woche',
    'Monat',
    'Jahr',
    'Kilogramm',
    'Gramm',
    'Liter',
    'Meter',
    'Kilometer',
    'Set',
    'Karton',
  ]),
  draftNoNumberYet: 'Entwurf — noch keine Nummer',
  issuedWithoutNumber: 'Ohne Nummer ausgestellt',
  scanToPaySepa: 'Zum Bezahlen scannen (SEPA)',
  paymentMethodsHeading: 'Zahlungsmethoden',
  remitTo: 'Zahlung an',
  customFieldsHeading: 'Zusätzliche Felder',
  acceptedOptionBadge: 'Akzeptiert',
  commonToAllOptionsHeading: 'Gemeinsam für alle Optionen',
  totalIncludingCommonLines: 'Gesamt (inkl. gemeinsamer Positionen)',
  correctsInvoice: (number, date) => `Berichtigt die Rechnung ${number} vom ${date}`,
  vatInNationalCurrency: (currency) => `USt. in ${currency}`,
  taxableInNationalCurrency: (currency) => `Bemessungsgrundlage in ${currency}`,
  exchangeRate: (rate, date) => `Wechselkurs: ${rate} (${date})`,
  identifierLabels: { VAT: 'USt-IdNr.', LEGAL_ID: 'Registernummer' },
  identifierMissing: 'fehlt',
  lineColumnLabels: {
    description: 'Bezeichnung',
    quantity: 'Menge',
    unit: 'Einheit',
    unitPrice: 'Einzelpreis',
    vatRate: 'USt.-Satz',
    discountPercent: 'Rabatt %',
    date: 'Leistungsdatum',
    option: 'Option',
  },
  headingLabels: {
    Invoice: 'Rechnung',
    Quote: 'Angebot',
    'Credit note': 'Gutschrift',
    'Purchase order': 'Bestellung',
    'Goods receipt': 'Wareneingang',
    'Received invoice': 'Eingangsrechnung',
    Expense: 'Ausgabe',
    Client: 'Kunde',
    Supplier: 'Lieferant',
    'Linked supplier': 'Verknüpfter Lieferant',
    'Origin document': 'Ursprungsdokument',
    'Corrects invoice': 'Berichtigte Rechnung',
    Date: 'Datum',
    'Due date': 'Fälligkeitsdatum',
    'Issue date': 'Ausstellungsdatum',
    'Expected delivery date': 'Voraussichtliches Lieferdatum',
    'Receipt date': 'Eingangsdatum',
    Currency: 'Währung',
    Notes: 'Anmerkungen',
    Lines: 'Positionen',
    Reason: 'Grund',
    'Corrected lines': 'Berichtigte Positionen',
    Reference: 'Referenz',
    "Supplier's invoice number": 'Rechnungsnummer des Lieferanten',
    'Net amount (excl. VAT)': 'Nettobetrag (ohne USt.)',
    'VAT amount': 'USt.-Betrag',
    'Gross amount (incl. VAT)': 'Bruttobetrag (inkl. USt.)',
    Description: 'Beschreibung',
    Amount: 'Betrag',
    Category: 'Kategorie',
    Receipt: 'Beleg',
    'Distance (km)': 'Entfernung (km)',
    'Rate per km': 'Satz pro km',
  },
  statusLabels: {
    draft: 'Entwurf',
    validated: 'validiert',
    sending: 'wird gesendet',
    sent: 'gesendet',
    send_failed: 'Versand fehlgeschlagen',
    cancelled: 'storniert',
    imported: 'importiert',
    signed: 'unterzeichnet',
    accepted: 'angenommen',
    refused: 'abgelehnt',
    recorded: 'erfasst',
    received: 'eingegangen',
    approved: 'genehmigt',
    rejected: 'zurückgewiesen',
  },
};

const PT: PdfChromeStrings = {
  status: 'Estado',
  date: 'Data',
  totals: 'Totais',
  net: 'Líquido',
  vatOn: (ratePercent, base) => `IVA ${ratePercent}% sobre ${base}`,
  salesTaxOn: (ratePercent, base) => `Imposto sobre vendas ${ratePercent}% sobre ${base}`,
  salesTaxRate: 'Taxa do imposto sobre vendas',
  paymentTerms: 'Condições de pagamento',
  netDays: (days) => `${days} dias líquidos`,
  dueOnReceipt: 'Pagamento na receção',
  total: 'Total',
  yes: 'Sim',
  no: 'Não',
  suggestedValueLabels: unitLabels([
    'Peça',
    'Unidade',
    'Hora',
    'Dia',
    'Semana',
    'Mês',
    'Ano',
    'Quilograma',
    'Grama',
    'Litro',
    'Metro',
    'Quilómetro',
    'Conjunto',
    'Caixa',
  ]),
  draftNoNumberYet: 'Rascunho — sem número ainda',
  issuedWithoutNumber: 'Emitido sem número',
  scanToPaySepa: 'Digitalize para pagar (SEPA)',
  paymentMethodsHeading: 'Formas de pagamento',
  remitTo: 'Pagamento a favor de',
  customFieldsHeading: 'Campos adicionais',
  acceptedOptionBadge: 'Aceite',
  commonToAllOptionsHeading: 'Comum a todas as opções',
  totalIncludingCommonLines: 'Total (incluindo linhas comuns)',
  correctsInvoice: (number, date) => `Retifica a fatura ${number} de ${date}`,
  vatInNationalCurrency: (currency) => `IVA em ${currency}`,
  taxableInNationalCurrency: (currency) => `Valor tributável em ${currency}`,
  exchangeRate: (rate, date) => `Taxa de câmbio: ${rate} (${date})`,
  identifierLabels: { VAT: 'Número de IVA', LEGAL_ID: 'Número de registo' },
  identifierMissing: 'em falta',
  lineColumnLabels: {
    description: 'Designação',
    quantity: 'Quantidade',
    unit: 'Unidade',
    unitPrice: 'Preço unitário',
    vatRate: 'Taxa de IVA',
    discountPercent: 'Desconto %',
    date: 'Data da prestação',
    option: 'Opção',
  },
  headingLabels: {
    Invoice: 'Fatura',
    Quote: 'Orçamento',
    'Credit note': 'Nota de crédito',
    'Purchase order': 'Nota de encomenda',
    'Goods receipt': 'Receção de mercadorias',
    'Received invoice': 'Fatura recebida',
    Expense: 'Despesa',
    Client: 'Cliente',
    Supplier: 'Fornecedor',
    'Linked supplier': 'Fornecedor associado',
    'Origin document': 'Documento de origem',
    'Corrects invoice': 'Fatura retificada',
    Date: 'Data',
    'Due date': 'Data de vencimento',
    'Issue date': 'Data de emissão',
    'Expected delivery date': 'Data de entrega prevista',
    'Receipt date': 'Data de receção',
    Currency: 'Moeda',
    Notes: 'Notas',
    Lines: 'Linhas',
    Reason: 'Motivo',
    'Corrected lines': 'Linhas retificadas',
    Reference: 'Referência',
    "Supplier's invoice number": 'Número da fatura do fornecedor',
    'Net amount (excl. VAT)': 'Valor líquido (sem IVA)',
    'VAT amount': 'Valor do IVA',
    'Gross amount (incl. VAT)': 'Valor bruto (com IVA)',
    Description: 'Descrição',
    Amount: 'Montante',
    Category: 'Categoria',
    Receipt: 'Recibo',
    'Distance (km)': 'Distância (km)',
    'Rate per km': 'Taxa por km',
  },
  statusLabels: {
    draft: 'rascunho',
    validated: 'validado',
    sending: 'a enviar',
    sent: 'enviado',
    send_failed: 'falha no envio',
    cancelled: 'anulado',
    imported: 'importado',
    signed: 'assinado',
    accepted: 'aceite',
    refused: 'recusado',
    recorded: 'registado',
    received: 'recebido',
    approved: 'aprovado',
    rejected: 'rejeitado',
  },
};

const CHROME_STRINGS: Record<RenderLanguage, PdfChromeStrings> = {
  en: EN,
  fr: FR,
  it: IT,
  pl: PL,
  de: DE,
  pt: PT,
};

/**
 * A document title or field heading in the recipient's language. Translated only for a shipped
 * document type printing one of its own English labels: a plugin's type or label, and a label of the
 * company's own wording, print exactly as declared.
 */
export function documentHeading(typeId: string, label: string, strings: PdfChromeStrings): string {
  if (!SHIPPED_TYPE_IDS.has(typeId) || !Object.hasOwn(strings.headingLabels, label)) return label;
  return strings.headingLabels[label as HeadingLabel];
}

/** The status line's value in the recipient's language, or the stored id when there is no wording. */
export function documentStatus(typeId: string, status: string, strings: PdfChromeStrings): string {
  if (!SHIPPED_TYPE_IDS.has(typeId)) return status;
  return strings.statusLabels[status] ?? status;
}

/** Looks up this render layer's OWN vocabulary for `language`. Every member of
 *  `SUPPORTED_RENDER_LANGUAGES` is a key of `CHROME_STRINGS` by construction (the `Record` type above
 *  is exhaustive, not `Partial`), so this never actually falls through to `EN` for a well-typed
 *  caller — the `?? EN` exists only as the same defensive floor `resolveRecipientLanguage` already is
 *  for a caller that reaches this with an unchecked value (e.g. straight from the database). */
export function pdfChromeStrings(language: RenderLanguage): PdfChromeStrings {
  return CHROME_STRINGS[language] ?? EN;
}

/**
 * The header a line-table column prints: the translation when the subfield is one of the standard line
 * columns AND still carries that column's own English label, otherwise the label exactly as declared.
 * A plugin's field, or a descriptor that renamed a standard column through `documentLineFields`'
 * `overrides`, keeps its own wording, the same "labels are plain data" rule as every other label.
 */
export function lineColumnHeader(
  subField: { key: string; label: string },
  strings: PdfChromeStrings,
): string {
  const key = subField.key as LineColumnKey;
  if (!Object.hasOwn(EN.lineColumnLabels, key) || EN.lineColumnLabels[key] !== subField.label) {
    return subField.label;
  }
  return strings.lineColumnLabels[key];
}

/**
 * `strings` with the tax named the way the seller's country names it: a sales-tax country prints
 * "Sales tax" where a VAT country prints "VAT", in the totals and in the line-table header. Any other
 * kind, or none, returns `strings` unchanged. Applied once per render, so every place that reads
 * `vatOn` or the `vatRate` header follows without knowing about tax kinds.
 */
export function withTaxWording(
  strings: PdfChromeStrings,
  taxKind: TaxSystemKind | undefined,
): PdfChromeStrings {
  if (taxKind !== 'SALES_TAX') return strings;
  return {
    ...strings,
    vatOn: strings.salesTaxOn,
    lineColumnLabels: { ...strings.lineColumnLabels, vatRate: strings.salesTaxRate },
  };
}
