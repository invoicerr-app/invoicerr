import { formatServerMessage } from '../messages/server-message';
import { DocumentTypeDescriptor, DocumentFieldDescriptor } from '../descriptors/types';
import { numberingDisplayState } from '../numbering/display-state';
import { decimalsFor, formatAmount, formatMinor, unitPriceDecimals } from '@/utils/financial';
import { formatDocumentDate } from '@/utils/document-locale';
import type { PaymentMethodPresentation } from '../payment-methods/types';
import type { DocumentTotals } from '../totals/compute-totals';
import type { CompanyLawLine } from '../company-law/company-law';
import type { TaxSystemKind } from '../tax/types';
import { fontFaceCssFor, fontStackFor } from './branding/font-catalog';
import { templateStyleBlock } from './branding/templates';
import { defaultVatRateCatalog, findVatRateById } from '../vat-rates/registry';
import {
  documentHeading,
  documentStatus,
  lineColumnHeader,
  pdfChromeStrings,
  PdfChromeStrings,
  withTaxWording,
} from './language/pdf-chrome-strings';
import { DEFAULT_RENDER_LANGUAGE, RenderLanguage } from './language/supported-languages';

/** The chrome vocabulary plus the document locale every amount and date on the page is written in
 *  (`RenderDocumentHtmlInput.documentLocale`). */
type RenderStrings = PdfChromeStrings & { documentLocale?: string | null };

/** The EXACT pre-branding values (chantier B, 2026-09-15) — what every render used unconditionally
 *  before `RenderDocumentHtmlInput.branding` existed, and what a company with no branding set still
 *  gets, verbatim: see `renderDocumentHtml`'s own header for the byte-for-byte guarantee this pair
 *  exists to uphold. Never read anywhere else — `fontStackFor`/an explicit `accentColor` are the only
 *  two ways to override either. */
const DEFAULT_ACCENT_COLOR = '#007bff';
const DEFAULT_BODY_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/**
 * Escapes HTML special characters — applied to ALL values from data to prevent injection.
 */
export function escapeHtml(value: string): string {
  // '&' first, so the entities the next replacements produce are never escaped twice.
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

/** The SAME emptiness test `hideWhenEmpty`'s top-level check (further below) and
 *  `validate.ts#isMissing` both already use — undefined/null/'' only, so a legitimately falsy value
 *  (0, false) is never treated as empty. Named and exported from neither: this is the one place an
 *  'array' row needs it too (see the 'array' case's own subfield-column filter, just below), so it
 *  is a local helper shared by both call sites in THIS file rather than duplicated inline twice. */
function isEmptyFieldValue(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/**
 * Render a single field's value as HTML, by kind. Returns the HTML representation of the value,
 * or a visible error marker for unknown kinds. Exported for render-field-value.spec.ts only.
 */
export function renderFieldValue(
  field: DocumentFieldDescriptor,
  value: unknown,
  referenceLabels: Record<string, string>,
  data: Record<string, unknown>,
  strings: RenderStrings,
  // An 'array' table's closing row (the totals), kept on the same page as the table's last line.
  tail = '',
): string {
  // Value is missing — render em-dash
  if (value === undefined || value === null || value === '') {
    return `—${tail}`;
  }

  switch (field.kind) {
    case 'text':
      return renderTextValue(field, value, strings);
    case 'longText':
      // A longText value is a string; the cast only states it, String() still runs on the value as before.
      return `<pre style="white-space: pre-wrap; word-wrap: break-word;">${escapeHtml(String(value as string))}</pre>`;
    case 'number':
      return escapeHtml(String(value));
    case 'money':
      return renderMoneyValue(field, value, data, strings);
    case 'date':
      return renderDateValue(value, strings);
    case 'boolean':
      return value ? strings.yes : strings.no;
    case 'select':
      return renderSelectValue(field, value);
    case 'reference':
      return renderReferenceValue(field, value, referenceLabels);
    case 'array':
      return renderArrayValue(field, value, referenceLabels, strings, tail);
    case 'rowSelection':
      return renderRowSelectionValue(value);
    default:
      // Unknown kind: visible marker that never hides
      return `[unrendered field kind &quot;${escapeHtml(field.kind)}&quot; for &quot;${escapeHtml(field.key)}&quot;]`;
  }
}

/** The placeholder printed for a missing value (an em dash), same as `renderFieldValue`'s own. */
const EMPTY_FIELD_VALUE = '\u2014';

function renderTextValue(field: DocumentFieldDescriptor, value: unknown, strings: RenderStrings): string {
  const stringValue = String(value);
  const suggested = field.suggestedValues?.find((entry) => entry.value === stringValue);
  if (suggested) {
    return escapeHtml(strings.suggestedValueLabels[suggested.value] ?? suggested.label);
  }
  return escapeHtml(stringValue);
}

function renderMoneyValue(
  field: DocumentFieldDescriptor,
  value: unknown,
  data: Record<string, unknown>,
  strings: RenderStrings,
): string {
  const currency = field.currencyField ? String(data[field.currencyField] ?? '') : field.currency;
  const amount = typeof value === 'number' ? value : Number(value);
  if (Number.isNaN(amount)) {
    return escapeHtml(String(value));
  }
  // A unit price may be finer than the currency's cents: print what was charged, not 0.00.
  const formatted =
    field.key === 'unitPrice' && unitPriceDecimals(amount, currency ?? '') > decimalsFor(currency ?? '')
      ? new Intl.NumberFormat(strings.documentLocale ?? 'en-US', {
          useGrouping: Boolean(strings.documentLocale),
          minimumFractionDigits: unitPriceDecimals(amount, currency ?? ''),
          maximumFractionDigits: unitPriceDecimals(amount, currency ?? ''),
        }).format(amount)
      : formatAmount(amount, currency ?? '', strings.documentLocale);
  return `${escapeHtml(formatted)} ${escapeHtml(currency ?? '')}`;
}

/** The stored text of a 'date' value, before any formatting: strings and numbers as they are, a
 *  Date as ISO 8601, anything else as JSON. */
function dateTextOf(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return JSON.stringify(value) ?? '';
}

// Escaped UNCONDITIONALLY, like every other kind here - never "only when the string fails to
// parse as a date". A value that parses is not thereby a YYYY-MM-DD string with a safe
// character set: the 'date' kind's own validator (descriptors/field-kinds.ts) accepts whatever
// `Date.parse` accepts, and V8's legacy parser accepts a trailing parenthesized comment (the
// one `Date.prototype.toString()` emits) holding arbitrary text. Trusting a parsed date let
// that text through as raw markup, into a page this module hands to a Chromium launched with
// `--no-sandbox` (see render-pdf.ts#launchBrowser) and reachable anonymously through a public
// share link - so what renders here decides whether submitted data can run as script inside
// the backend's own network. Escape first; there is no formatting to preserve, this returns
// the stored string either way, written in the document locale when there is one.
function renderDateValue(value: unknown, strings: RenderStrings): string {
  return escapeHtml(formatDocumentDate(dateTextOf(value), strings.documentLocale));
}

function renderSelectValue(field: DocumentFieldDescriptor, value: unknown): string {
  const option = field.options?.find((o) => o.value === String(value));
  if (option) {
    return escapeHtml(option.label);
  }
  // A PDF is rendered from the country-blind descriptor, whose VAT rate field has no options (only
  // `descriptors/company-view.ts` fills them), while the stored value is the catalog id. Resolved here
  // the same way `totals/compute-totals.ts` resolves it, so the line column and the totals agree.
  const rate = field.usesVatRateCatalog ? findVatRateById(defaultVatRateCatalog, String(value)) : undefined;
  return escapeHtml(rate ? `${rate.rate}%` : String(value));
}

function renderReferenceValue(
  field: DocumentFieldDescriptor,
  value: unknown,
  referenceLabels: Record<string, string>,
): string {
  // field.key -> referenceLabels lookup
  const label = referenceLabels[field.key];
  if (label) {
    return escapeHtml(label);
  }
  return escapeHtml(String(value));
}

// 'hiddenReference' subfields (e.g. a line's `articleId`) are excluded
// BEFORE the header/body loops below even run - not via `hideWhenEmpty`'s "skip a per-row cell
// that happens to be empty" check (this loop never applies that hint to subfields at all, and a
// populated `articleId` is exactly the case that must still never print), so there is neither a
// header column nor a per-row cell for one, ever, regardless of value. See types.ts's own
// `entity` doc comment ("ALSO the target hint for 'hiddenReference'") for the full rationale.
//
// A SECOND, narrower filter follows: a subfield that opts into `hideWhenEmpty` (e.g. the
// invoice/quote line's own `date` - invoice.descriptor.ts) gets NO COLUMN AT ALL - not merely
// an empty cell - when EVERY row in THIS document leaves it unset. This is what keeps a
// document saved before such a field existed rendering byte-for-byte as it always did: an old
// `lines` array has no row with the key at all, so the column never appears, exactly as if the
// field had never been declared. The moment ANY row in the document sets a value, the column
// appears for every row - a row that still lacks it prints the ordinary em-dash placeholder,
// never a broken or ragged table. A subfield that does NOT opt in keeps the universal
// always-a-column behavior unchanged, same as every top-level field's own `hideWhenEmpty`.
function renderArrayValue(
  field: DocumentFieldDescriptor,
  value: unknown,
  referenceLabels: Record<string, string>,
  strings: RenderStrings,
  tail: string,
): string {
  const rows = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  if (rows.length === 0) {
    return `${EMPTY_FIELD_VALUE}${tail}`;
  }
  const subFields = (field.fields ?? [])
    .filter((subField) => subField.kind !== 'hiddenReference' && !subField.notPrinted)
    .filter(
      (subField) => !subField.hideWhenEmpty || rows.some((row) => !isEmptyFieldValue(row[subField.key])),
    );
  let html = '<table style="border-collapse: collapse; width: 100%; margin-top: 8px;">';
  // Header
  html += '<thead><tr style="border-bottom: 1px solid #ccc;">';
  for (const subField of subFields) {
    html += `<th style="text-align: left; font-weight: bold;">${escapeHtml(lineColumnHeader(subField, strings))}</th>`;
  }
  html += '</tr></thead>';
  // Body
  html += '<tbody>';
  for (const row of rows) {
    html += '<tr style="border-bottom: 1px solid #eee;">';
    for (const subField of subFields) {
      const cellValue = renderFieldValue(subField, row[subField.key], referenceLabels, row, strings);
      html += `<td>${cellValue}</td>`;
    }
    html += '</tr>';
  }
  if (tail) {
    html += `<tr class="table-tail"><td colspan="${subFields.length}">${tail}</td></tr>`;
  }
  html += '</tbody></table>';
  return html;
}

function renderRowSelectionValue(value: unknown): string {
  const ids = Array.isArray(value) ? (value as string[]) : [];
  if (ids.length === 0) {
    return EMPTY_FIELD_VALUE;
  }
  let html = '<ul style="margin: 8px 0 8px 20px;">';
  for (const id of ids) {
    html += `<li>${escapeHtml(id)}</li>`;
  }
  html += '</ul>';
  return html;
}

/**
 * The net/VAT-breakdown/gross/warnings ROWS shared by the ordinary single totals section AND, since
 * issue #373 ("quotes with options"), each per-option group's own mini totals block below - extracted
 * so the two never drift apart on rounding, VAT-aggregation, or the `showVat` rule (see
 * `DocumentTotals.showVat`'s own header, compute-totals.ts). Returns the INNER rows only, not the
 * outer `.totals-section`/label wrapper - callers differ on that (the global section gets its own
 * heading; a group gets one heading for the whole option, not a second "Totals" label repeated inside
 * it), so wrapping stays each caller's own job.
 */
function renderTotalsRows(
  totals: DocumentTotals,
  strings: RenderStrings,
  // Issue #373 follow-up ("no meaningless common total") - true only for a REAL option's own block,
  // and only when a common group exists alongside it (`renderOptionGroupsField`'s own call site):
  // swaps the gross row's label for `strings.totalIncludingCommonLines` so a reader can tell this
  // figure already folds the common lines in, without the common group printing a total of its own
  // to point back at. Never true for the ordinary single-total section, or for a common group's own
  // (line-only) block, which no longer calls this function for its totals at all.
  totalLabelIncludesCommon = false,
): string {
  const currency = totals.currency || '—';
  const showVat = totals.showVat !== false;

  let html = '';
  if (showVat) {
    const netDisplay = formatMinor(totals.netMinor, currency, strings.documentLocale);
    html += `
      <div class="totals-row">
        <span>${escapeHtml(strings.net)}</span>
        <span class="totals-amount">${escapeHtml(netDisplay)}</span>
      </div>
`;
    for (const entry of totals.vatBreakdown) {
      const baseDisplay = formatMinor(entry.baseMinor, currency, strings.documentLocale);
      const vatDisplay = formatMinor(entry.vatMinor, currency, strings.documentLocale);
      html += `
      <div class="totals-row">
        <span>${escapeHtml(strings.vatOn(entry.ratePercent.toString(), baseDisplay))}</span>
        <span class="totals-amount">${escapeHtml(vatDisplay)}</span>
      </div>
`;
    }
  }

  const grossDisplay = formatMinor(totals.grossMinor, currency, strings.documentLocale);
  const grossLabel = totalLabelIncludesCommon ? strings.totalIncludingCommonLines : strings.total;
  html += `
      <div class="totals-row summary">
        <span>${escapeHtml(grossLabel)}</span>
        <span class="totals-amount">${escapeHtml(grossDisplay)}</span>
      </div>
`;

  if (totals.warnings.length > 0) {
    html += `
      <div class="warnings-section">
`;
    for (const warning of totals.warnings) {
      html += `        <div class="warning-item">${escapeHtml(formatServerMessage(warning))}</div>\n`;
    }
    html += `      </div>\n`;
  }

  return html;
}

/**
 * Issue #517: the extra rows printed under the ordinary totals section when the seller's own
 * country required its VAT (and, for Italy, its taxable amount too) converted into the country's own
 * national currency (`RenderDocumentHtmlInput.vatNationalCurrency`'s own header). A tiny, separate
 * function rather than folded into `renderTotalsRows` above: that one is SHARED with each per-option
 * group's own mini totals block, and this fact is a document-level one, never a per-option one (see
 * that input's own header). Keeping this separate is what makes it trivially impossible to print
 * this once per option by accident.
 */
function renderVatNationalCurrencyRows(
  vatNationalCurrency: NonNullable<RenderDocumentHtmlInput['vatNationalCurrency']>,
  strings: RenderStrings,
): string {
  const { currency, vatMinor, taxableMinor, rate, rateAsOf } = vatNationalCurrency;
  let html = '';

  if (taxableMinor !== null) {
    const taxableDisplay = formatMinor(taxableMinor, currency, strings.documentLocale);
    html += `
      <div class="totals-row totals-converted">
        <span>${escapeHtml(strings.taxableInNationalCurrency(currency))}</span>
        <span class="totals-amount">${escapeHtml(taxableDisplay)}</span>
      </div>
`;
  }

  const vatDisplay = formatMinor(vatMinor, currency, strings.documentLocale);
  html += `
      <div class="totals-row totals-converted">
        <span>${escapeHtml(strings.vatInNationalCurrency(currency))}</span>
        <span class="totals-amount">${escapeHtml(vatDisplay)}</span>
      </div>
      <div class="totals-row totals-converted-rate">
        <span class="totals-note">${escapeHtml(strings.exchangeRate(String(rate), rateAsOf))}</span>
      </div>
`;

  return html;
}

/**
 * Renders the "lines" array field as several grouped, labelled tables - one per option - instead of
 * the ordinary single flat table `renderFieldValue`'s 'array' case produces. Reuses that EXACT case
 * for each group's own table (by handing it a synthetic field descriptor whose `fields` drop the
 * grouping subfield itself - the option name is already the group's own heading, a redundant column
 * for it would repeat the same word on every single row): no separate table-rendering logic to keep in
 * sync with the ordinary one, which is also what makes an old document's own `hideWhenEmpty` column
 * rules (e.g. the quote line's `date`) apply identically inside a group as they do outside one.
 */
function renderOptionGroupsField(
  field: DocumentFieldDescriptor,
  value: unknown,
  optionGroups: NonNullable<RenderDocumentHtmlInput['optionGroups']>,
  referenceLabels: Record<string, string>,
  documentData: Record<string, unknown>,
  strings: RenderStrings,
  // The company's own accent color (`renderDocumentHtml`'s own `accentColor` local) - applied INLINE
  // here rather than through a static CSS rule referencing it: a static rule would put the literal
  // color into the <style> block of EVERY document, options or not, which is exactly the "PDF
  // unchanged" byte-for-byte guarantee a 0/1-option quote (and every other document type) still holds
  // - see this file's own `renderDocumentHtml` header on `optionGroups`.
  accentColor: string,
): string {
  const allRows = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  const fieldWithoutGroupKey: DocumentFieldDescriptor = {
    ...field,
    fields: (field.fields ?? []).filter((subField) => subField.key !== optionGroups.groupFieldKey),
  };

  let html = '';
  for (const group of optionGroups.groups) {
    // Issue #373 follow-up ("common lines") - the ONE synthetic group `render-instance-pdf.ts` ever
    // builds with `isCommon: true`: its own rows are every line with NO `option` tag at all, never
    // matched by `row[groupFieldKey] === group.label` (an empty `label` would never equal a genuinely
    // untagged row's own empty string reliably across browsers' own trim/coercion quirks, so this is
    // matched explicitly instead). A REAL option's group still matches exactly as before - an empty
    // (never trimmed-to-empty) `option` value can never accidentally equal one of THOSE labels either,
    // since `deriveQuoteOptions` never derives an empty string as an option name.
    const groupRows = group.isCommon
      ? allRows.filter((row) => {
          const raw = row[optionGroups.groupFieldKey];
          return typeof raw !== 'string' || raw.trim() === '';
        })
      : allRows.filter((row) => {
          const raw = row[optionGroups.groupFieldKey];
          return typeof raw === 'string' && raw.trim() === group.label;
        });
    // The common group is never "the accepted option" - it was never a choice to begin with.
    const isAccepted = !group.isCommon && optionGroups.acceptedOption === group.label;
    const heading = group.isCommon ? strings.commonToAllOptionsHeading : escapeHtml(group.label);
    // Issue #373 follow-up ("no meaningless common total") - the common group prints its OWN lines
    // only, never a "Total" underneath them: that figure looked like a price the client could pay on
    // its own, when it is really only ever billed as part of whichever option is chosen. Each REAL
    // option's own totals block below still folds the common lines' amounts in exactly as before
    // (`group.totals` is already the MERGED figure, `computeQuoteOptionTotals`'s own header) - only
    // the label changes, to say so, whenever a common group exists at all alongside it.
    const hasCommonGroup = optionGroups.groups.some((g) => g.isCommon);
    const totalsBlock = group.isCommon
      ? ''
      : `
      <div class="totals-section">
${renderTotalsRows(group.totals, strings, hasCommonGroup)}
      </div>`;

    html += `
    <div class="option-group">
      <div class="option-group-heading" style="color: ${accentColor};">${heading}${
        isAccepted ? `<span class="accepted-badge">(${escapeHtml(strings.acceptedOptionBadge)})</span>` : ''
      }</div>
      <div class="field-value">${renderFieldValue(fieldWithoutGroupKey, groupRows, referenceLabels, documentData, strings, totalsBlock)}</div>
    </div>
`;
  }
  return html;
}

/** One country-mandated mention to print in the footer block — see `RenderDocumentHtmlInput.legalMentions`.
 *  `legalRef` is deliberately UNUSED by the renderer below: it is carried so a reader of the DATA can
 *  check it, never surfaced on the document itself — the same convention
 *  `mentions/invoice-notes.ts#ResolvedInvoiceNote` already documents at its own source. */
export interface RenderableLegalMention {
  text: string;
  legalRef: string;
}

export interface PartyAddress {
  address?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  postalCode?: string | null;
  /** State, province or region, printed on the locality line when present. */
  state?: string | null;
  country?: string | null;
}

export interface PartyIdentifierLine {
  scheme: string;
  label?: string;
  /** `null` prints the missing marker in its place. */
  value: string | null;
}

function renderPartyIdentifiers(
  identifiers: readonly PartyIdentifierLine[] | undefined,
  strings: RenderStrings,
): string {
  if (!identifiers?.length) return '';
  const lines = identifiers
    .map((identifier) => {
      const label = identifier.label ?? strings.identifierLabels[identifier.scheme] ?? identifier.scheme;
      const value =
        identifier.value === null
          ? `<span class="identifier-missing">${escapeHtml(strings.identifierMissing)}</span>`
          : escapeHtml(identifier.value);
      return `<div><strong>${escapeHtml(label)}:</strong> ${value}</div>`;
    })
    .join('');
  return `\n        <div class="party-identifiers">${lines}</div>`;
}

function renderCompanyLaw(lines: readonly CompanyLawLine[] | undefined, strings: RenderStrings): string {
  if (!lines?.length) return '';
  const rendered = lines
    .map((line) => {
      const parts = line.parts
        .map((part) => {
          if ('text' in part) return escapeHtml(part.text);
          const marker = escapeHtml(`${part.missing}: ${strings.identifierMissing}`);
          return `<span class="identifier-missing">${marker}</span>`;
        })
        .join('');
      return `<div>${parts}</div>`;
    })
    .join('');
  return `\n        <div class="party-identifiers company-law">${rendered}</div>`;
}

function renderPartyAddress(party: PartyAddress): string {
  // With a state, the locality reads "City, ST 12345" (the order the countries that print a
  // subdivision in the address use); without one, "12345 City" as before.
  const locality = party.state
    ? [[party.city, party.state].filter(Boolean).join(', '), party.postalCode].filter(Boolean).join(' ')
    : [party.postalCode, party.city].filter(Boolean).join(' ');
  return [party.address, party.addressLine2, locality, party.country]
    .filter(Boolean)
    .map((line) => `<div>${escapeHtml(String(line))}</div>`)
    .join('');
}

/** Kinds whose value fits on one short line, printed in the compact grid under the parties. */
const COMPACT_FIELD_KINDS = new Set(['text', 'number', 'money', 'date', 'boolean', 'select', 'reference']);

export interface RenderDocumentHtmlInput {
  descriptor: DocumentTypeDescriptor;
  instance: {
    id: string;
    status: string;
    data: Record<string, unknown>;
    createdAt: Date;
    /** See DocumentInstance's own schema comment and numbering/ — absent/null before the type's own
     *  `numbering.onEnterStatus` is first reached, or for a type that never declares `numbering` at
     *  all (e.g. "expense", "credit-note" — see their own descriptors). Optional so every existing
     *  caller/fixture that never mentions numbering keeps compiling unchanged. */
    displayNumber?: string | null;
    /** Portugal's ATCUD (`ATCUD:CodigodeValidação-NumeroSequencial`, Portaria n.º 195/2020, art. 4.º
     *  n.º 1) — frozen onto the instance the same moment `displayNumber` is (`actions/
     *  atcud-issuance.ts`). Absent/null for every document that is not a numbered Portuguese invoice.
     *  Printed once here, near the document number, for anyone reading this HTML directly; the "on
     *  EVERY page" legal requirement (art. 4.º n.º 3) is instead satisfied by a REPEATING PDF footer —
     *  see `render-pdf.ts#RenderPdfOptions.footerText` and `render-instance-pdf.ts`, which is the only
     *  caller that ever fills this same string into both places. */
    atcud?: string | null;
  };
  /**
   * Issue #494: whether the header prints the "Status: <status>" line at all. Decided by the caller
   * (`render-instance-pdf.ts`, through `status-line-policy.ts`), never here: this pure function does
   * not know whether it is rendering a working copy or the copy a client keeps. Absent means printed,
   * so every caller that never asked (the branding preview, dozens of specs) keeps its exact bytes.
   */
  printStatus?: boolean;
  company: PartyAddress & {
    name: string;
    identifiers?: readonly PartyIdentifierLine[];
    /** The seller's company-law mentions, printed right under its name. */
    companyLaw?: readonly CompanyLawLine[];
  };
  /**
   * The party the document is addressed to, printed next to the seller instead of as an ordinary
   * field. `fieldKey` names the descriptor field it stands for, which the field loop then skips. Absent
   * keeps that field in the ordinary field list.
   */
  recipient?: PartyAddress & { fieldKey: string; name: string; identifiers?: readonly PartyIdentifierLine[] };
  referenceLabels: Record<string, string>;
  /**
   * Issue #507 - the invoice a LINKED credit note corrects, printed in the header next to the date
   * (CGI art. 289, I, 5 asks a correcting document to reference the initial invoice "de façon
   * spécifique et non équivoque": its number and its date). Absent for every other document, and for
   * a FREE credit note, which then renders byte-for-byte as before.
   */
  correctedInvoice?: { displayNumber: string | null; issueDate: string | null };
  /**
   * Issue #507 - the rows a 'rowSelection' field points at, already resolved by the caller, keyed by
   * that field's key: `field` is the SOURCE array field (its subfields give the table's columns) and
   * `rows` the selected source rows. A field present here renders as the same table an 'array' field
   * does, instead of the bare list of row ids it otherwise prints. Absent keeps that old rendering.
   */
  resolvedRowSelections?: Record<string, { field: DocumentFieldDescriptor; rows: Record<string, unknown>[] }>;
  totals?: DocumentTotals;
  /**
   * Issue #517: the VAT (and, for Italy, the taxable amount too) already converted and frozen onto
   * this instance into the seller's own COUNTRY's national currency
   * (`DocumentInstance.vatNationalCurrency*`, `documents/vat-currency/`), printed as extra rows
   * under the ordinary totals section. Absent for every document whose seller country has no active
   * requirement, or whose invoice currency already IS the national one, exactly the pre-existing
   * totals block, byte-for-byte. Never shown alongside `optionGroups` for the SAME reason `totals`
   * itself is not: this is a document-level fact, not a per-option one.
   */
  vatNationalCurrency?: {
    currency: string;
    vatMinor: number;
    taxableMinor: number | null;
    rate: number;
    rateAsOf: string;
  } | null;
  /**
   * Issue #373 ("quotes with options") - when the quote offers 2+ options
   * (`options/quote-options.ts#computeQuoteOptionTotals`), the caller passes THIS instead of `totals`,
   * never both: a quote with several options prints NO global total (summing them together would be
   * exactly the meaningless number this issue exists to stop printing) - see this file's own
   * `renderDocumentHtml`, which renders each group as its own labelled table with its own totals, in
   * place of the ordinary single `lines` table + global totals section. `arrayFieldKey`/`groupFieldKey`
   * name which array field and which of ITS OWN subfields to group by ("lines"/"option" for the quote
   * today) - kept as data, not hardcoded to "quote", the same "a descriptor is data" discipline this
   * whole render layer already holds, even though only the quote descriptor declares an `option`
   * subfield today. Absent (every OTHER document type, and a quote with fewer than two options) means
   * exactly what it always meant before this field existed: the ordinary single-table, single-totals
   * render, byte-for-byte.
   */
  optionGroups?: {
    arrayFieldKey: string;
    groupFieldKey: string;
    /** The option currently recorded as ACCEPTED (`DocumentInstance.acceptedOption`), so its own group
     *  gets the "Accepted" badge - null/undefined (not yet chosen, still "draft"/"sent") marks none. */
    acceptedOption?: string | null;
    /**
     * One entry per real option, PLUS an optional leading entry for the lines nobody tagged at all
     * (`options/quote-options.ts#computeCommonLineTotals`) - `isCommon: true` on that one entry only.
     * `label` is ignored for it (the heading comes from `PdfChromeStrings.commonToAllOptionsHeading`
     * instead, so it is translated like every other chrome string this render layer owns); its rows
     * are matched by "no `option` tag at all", never by label equality - see
     * `renderOptionGroupsField`'s own header. It never gets the "Accepted" badge (a common line was
     * never itself a choice) and its OWN totals are purely informational: each REAL option's own
     * totals already fold the common contribution in (`computeQuoteOptionTotals`'s own header), so
     * this group exists only so a reader can see where that contribution came from.
     */
    groups: { label: string; totals: DocumentTotals; isCommon?: boolean }[];
  };
  /**
   * The mentions to print in their OWN footer block, resolved by the caller (`render-instance-pdf.ts`'s
   * `legalMentionsFor`, gated on `descriptor.usesLegalMentions`): the country-mandated ones (from the
   * seller's country and this instance's own issue date) FOLLOWED by the tax engine's own
   * `__crossBorderMentions` sidecar, when this instance has one (a cross-border invoice, or a domestic
   * invoice from a seller under a non-STANDARD tax scheme — see that function's own comment). Absent
   * or empty prints NO block at all — not an empty framed section, nothing (see this file's
   * own `renderDocumentHtml`) — so a country with no mentions, or a document type that never opts
   * in, produces byte-for-byte the same HTML this function always produced.
   *
   * Deliberately a SEPARATE parameter from the descriptor's own `fields` loop below, never folded
   * into the document's user-editable `notes` field: mixing the two would let a user delete or edit
   * a mention whose absence is an administrative offence — this is a fact about a JURISDICTION, not
   * about this one document instance.
   */
  legalMentions?: RenderableLegalMention[];
  /**
   * "QR SEPA / GiroCode" — the pre-rendered EPC069-12 QR bitmap (already a
   * `data:image/png;base64,...` URI, from `sepa-qr.ts#renderSepaQrDataUri`) to print near the totals,
   * so the payer can scan it straight from the PDF. A TOP-LEVEL input, deliberately not folded into
   * `company` above: unlike the company's own address, this is not a fact ABOUT the company, it is the
   * outcome of gating THIS document instance's own currency/amount/type (see `render-instance-pdf.ts`'s
   * `sepaPaymentQrFor`, the only caller that ever fills this in). Absent prints NO block at all — same
   * "nothing, not an empty frame" discipline `legalMentions` above already holds — so a document with
   * no IBAN on file, a non-EUR currency, a zero/negative total, or a type that never opts in
   * (`descriptor.usesPaymentQr`) renders byte-for-byte the same HTML this function always produced.
   */
  paymentQr?: { dataUri: string };
  /**
   * "Payment methods" — every ENABLED payment method's own presentation
   * (payment-methods/persistence.ts#resolveEnabledPaymentMethodPresentations, gated by the caller on
   * `descriptor.usesPaymentMethods` — see that flag's own header in descriptors/types.ts). A TOP-LEVEL
   * input, the same reasoning `paymentQr` right above already gives: this is the outcome of resolving
   * THIS company's own configuration against THIS document's own amount/currency, not a fact about the
   * company header block. Absent OR EMPTY prints NO block at all — the same "nothing, not an empty
   * frame" discipline `paymentQr`/`legalMentions` already hold, so a company with no method enabled
   * yet, or a document type that never opts in, renders byte-for-byte the same HTML this function
   * always produced.
   */
  paymentMethods?: PaymentMethodPresentation[];
  /**
   * The payee printed under a "Remit to" heading in the payment section, filled by the caller only
   * when the seller's country file declares `mentions.remitTo`. Absent prints nothing.
   */
  remitTo?: PartyAddress & { name: string };
  /**
   * Custom fields — the company's OWN custom fields that
   * actually carry a value on THIS instance, resolved by the caller
   * (`render-instance-pdf.ts#companyCustomFieldsFor`) from `company-custom-fields/`. Deliberately its
   * OWN top-level block, never merged into the ordinary `descriptor.fields` loop above: the feature's
   * own spec calls for a single "additional fields" section at the END of the document, not scattered
   * insertions among the type's native fields — the same "a dedicated block, not a free insertion"
   * decision `legalMentions` already models for a different, country-mandated concern. Absent or
   * empty prints NO block at all — the same "nothing, not an empty frame" discipline every other
   * optional block on this page already holds, so a document whose company has defined no custom
   * field (or filled none in) renders byte-for-byte the same HTML it always did.
   *
   * Carries the RAW descriptor + value pair (not a pre-formatted string): the block below runs each
   * one through this file's own `renderFieldValue`, the exact same per-KIND formatter (money/date/
   * boolean/select, …) the main fields loop above already uses, rather than a second, divergent
   * formatting path the caller (`render-instance-pdf.ts#companyCustomFieldsFor`) would have to keep
   * in sync with this one by hand.
   */
  customFields?: { field: DocumentFieldDescriptor; value: unknown }[];
  /**
   * Per-recipient document language — which language this render's
   * OWN chrome vocabulary (`language/pdf-chrome-strings.ts`: "Status", "Totals", "VAT … on …", …) is
   * printed in. Resolved by the caller (`render-instance-pdf.ts`, from the document's own client and
   * the company's default — see `language/resolve-recipient-language.ts`), never guessed here.
   *
   * Absent defaults to `DEFAULT_RENDER_LANGUAGE` ('en') rather than being required: every pre-existing
   * caller of this function (dozens of specs, plus any third-party code built against this signature
   * before this feature existed) keeps producing byte-for-byte the same English chrome it always did,
   * without having to learn about a language it never asked for. A shipped type's own English title
   * and field headings are translated too (`documentHeading`); any other `descriptor.label`/
   * `field.label`, and every `option.label`, stays exactly what the descriptor wrote (see
   * `descriptors/types.ts`'s own comment on `label`: "plain data, not an i18n key").
   */
  language?: RenderLanguage;
  /**
   * BCP 47 locale (`Company.documentLocale`, e.g. "en-US") every amount and date on the page is
   * written in: `1,234.56 USD`, `12/10/2026`. Absent or null keeps the plain rendering
   * (`1234.56 USD`, `2026-12-10`) byte for byte.
   */
  documentLocale?: string | null;
  /**
   * The kind of tax the seller's country levies (`taxSystem.kind` in its country file), resolved by
   * the caller. `SALES_TAX` names the tax "Sales tax" instead of "VAT" in the totals and the line-table
   * header (`withTaxWording`). Absent keeps the VAT wording.
   */
  taxKind?: TaxSystemKind;
  /** The buyer's state, named on each sales tax line of a domestic sale. */
  taxJurisdiction?: string;
  /**
   * Calendar days from the issue date to the due date, resolved by the caller
   * (`tax-wording.ts#paymentTermDays`). Printed in the header as "Payment terms: Net 30", or "Due on
   * receipt" for zero. Absent prints no such line.
   */
  paymentTermDays?: number;
  /**
   * Chantier B (2026-09-15 product decision) — the company's OWN document
   * branding, resolved by the caller (`render-instance-pdf.ts`) from `Company.brandingAccentColor`/
   * `brandingFont`/`brandingLogoId`/`brandingTemplate`. The PDF itself stays a FIXED document — no
   * user-editable HTML, ever; these are presentation values applied over the one hardcoded layout below,
   * the same "a country is data" discipline this codebase already holds elsewhere, turned toward
   * typography/color instead of law.
   *
   * Absent, or every field inside it absent/null, renders BYTE-FOR-BYTE the same HTML this function
   * always produced — `render-html.spec.ts`'s own non-regression test pins exactly that. Each field
   * degrades independently: an unrecognized `font` key (a stale value from a since-shrunk catalog)
   * falls back to the system stack exactly like an absent one, never a broken `font-family`; a missing
   * `logoDataUri` prints no logo block at all, not an empty frame — the same "nothing, not an empty
   * frame" discipline `legalMentions`/`paymentQr` above already hold for their own absent case.
   */
  branding?: {
    /** Hex `#rrggbb`, validated by `company/branding/branding.service.ts` before it ever reaches
     *  here — this function trusts it verbatim and applies it to the four rules that used to
     *  hardcode `#007bff` (the header rule, field labels, totals label, custom-fields heading). */
    accentColor?: string | null;
    /** A `branding/font-catalog.ts` key. */
    font?: string | null;
    /** Already a `data:image/...;base64,...` URI — resolved by the caller, never fetched by this
     *  pure function itself (the same discipline `paymentQr`'s own header documents for its own
     *  pre-rendered image). */
    logoDataUri?: string | null;
    /** A `branding/templates.ts` key: one stylesheet over the same markup. Absent or `classic` adds
     *  nothing at all. */
    template?: string | null;
  };
}

/** "Due on receipt" for a zero-day term, "Net {days}" otherwise. */
function paymentTermLabel(days: number, strings: PdfChromeStrings): string {
  if (days === 0) return strings.dueOnReceipt;
  return strings.netDays(String(days));
}

/**
 * Pure function: renders a document as self-contained HTML with inline styles.
 * Never relies on external CSS or fonts — everything is inline.
 */
export function renderDocumentHtml(input: RenderDocumentHtmlInput): string {
  const { descriptor, instance, company, referenceLabels } = input;
  const strings: RenderStrings = {
    ...withTaxWording(
      pdfChromeStrings(input.language ?? DEFAULT_RENDER_LANGUAGE),
      input.taxKind,
      input.taxJurisdiction,
    ),
    documentLocale: input.documentLocale ?? null,
  };
  let paymentTermsHtml = '';
  if (input.paymentTermDays !== undefined) {
    const term = escapeHtml(paymentTermLabel(input.paymentTermDays, strings));
    paymentTermsHtml = `\n          <div class="payment-terms"><strong>${escapeHtml(strings.paymentTerms)}:</strong> ${term}</div>`;
  }

  // A document that carries its own issue date prints it with its fields, so the header adds none.
  const hasIssueDate = descriptor.fields.some(
    (field) => field.key === 'issueDate' && !isEmptyFieldValue(instance.data.issueDate),
  );
  const createdDateHtml = hasIssueDate
    ? ''
    : `<div><strong>${escapeHtml(strings.date)}:</strong> ${escapeHtml(
        formatDocumentDate(new Date(instance.createdAt).toISOString().split('T')[0], strings.documentLocale),
      )}</div>`;
  const correctedIssueDate = input.correctedInvoice?.issueDate
    ? formatDocumentDate(input.correctedInvoice.issueDate, strings.documentLocale)
    : '-';

  // Chantier B — see `RenderDocumentHtmlInput.branding`'s own header for the byte-for-byte guarantee
  // every one of these three defaults exists to uphold when `input.branding` (or a given field on it)
  // is absent.
  const accentColor = input.branding?.accentColor || DEFAULT_ACCENT_COLOR;
  const companyFontStack = fontStackFor(input.branding?.font);
  const bodyFontStack = companyFontStack ?? DEFAULT_BODY_FONT_STACK;
  const fontFaceCss = fontFaceCssFor(input.branding?.font);
  // A trailing `\n  ` (matching this file's own indentation) ONLY when non-empty, so splicing this
  // right after the main `</style>` below adds nothing at all — not even a blank line — for the
  // default, unbranded case.
  const fontFaceStyleBlock = fontFaceCss ? `\n  <style>${fontFaceCss}</style>` : '';
  const templateStyle = templateStyleBlock(input.branding?.template, accentColor, companyFontStack);
  const logoDataUri = input.branding?.logoDataUri || null;
  // Same "adds nothing at all when absent" discipline as `fontFaceStyleBlock` above — see this
  // block's own splice point in the header markup below.
  const logoBlockHtml = logoDataUri ? `<img src="${escapeHtml(logoDataUri)}" alt="" class="logo">` : '';
  const recipient = input.recipient;
  const heading = (label: string) => documentHeading(descriptor.id, label, strings);
  const recipientLabel = recipient
    ? heading(descriptor.fields.find((field) => field.key === recipient.fieldKey)?.label ?? '')
    : '';

  // Shares `numberingDisplayState` with the frontend so the PDF and the screen never disagree on an
  // unnumbered document.
  const unnumberedLabel =
    numberingDisplayState(descriptor, instance) === 'awaiting'
      ? strings.draftNoNumberYet
      : strings.issuedWithoutNumber;

  let html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(heading(descriptor.label))}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: ${bodyFontStack};
      font-size: 13px;
      line-height: 1.45;
      color: #333;
      background: white;
    }
    .container {
      max-width: 800px;
      margin: 0 auto;
      background: white;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
      border-bottom: 2px solid ${accentColor};
      padding-bottom: 12px;
      margin-bottom: 16px;
      break-inside: avoid;
    }
    .logo {
      display: block;
      max-height: 64px;
      max-width: 240px;
    }
    .document-heading {
      margin-left: auto;
      text-align: right;
    }
    .document-title {
      font-size: 24px;
      font-weight: bold;
      line-height: 1.2;
    }
    .document-number {
      font-size: 14px;
      color: #555;
    }
    .document-atcud {
      font-size: 11px;
      color: #555;
      font-family: monospace;
    }
    .document-meta {
      font-size: 11px;
      color: #666;
      margin-top: 4px;
    }
    .parties {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      margin-bottom: 16px;
      break-inside: avoid;
    }
    .party-label-spacer {
      visibility: hidden;
    }
    .company-name {
      font-size: 15px;
      font-weight: bold;
    }
    .company-address {
      color: #555;
    }
    .party-identifiers {
      margin-top: 4px;
      font-size: 11px;
      color: #555;
    }
    .identifier-missing {
      color: #b42318;
      font-style: italic;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px 16px;
      padding: 8px 12px;
      margin-bottom: 16px;
      background: #f7f7f7;
      border-radius: 4px;
      break-inside: avoid;
    }
    .field-row {
      margin-bottom: 16px;
    }
    .field-label {
      font-weight: bold;
      font-size: 10px;
      color: ${accentColor};
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 2px;
    }
    .field-value {
      font-size: 13px;
      color: #333;
      word-break: break-word;
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    thead {
      display: table-header-group;
    }
    thead tr {
      background: #f0f0f0;
      border-bottom: 2px solid #ddd;
    }
    th {
      padding: 6px 8px;
      text-align: left;
      font-weight: bold;
      font-size: 11px;
    }
    tr {
      break-inside: avoid;
    }
    th,
    td {
      word-break: normal;
    }
    td:first-child {
      overflow-wrap: anywhere;
    }
    tbody tr.table-tail {
      break-before: avoid;
      border-bottom: none;
    }
    tr.table-tail > td {
      padding: 0;
    }
    tbody tr {
      border-bottom: 1px solid #eee;
    }
    td {
      padding: 6px 8px;
      font-size: 13px;
      vertical-align: top;
    }
    pre {
      white-space: pre-wrap;
      word-wrap: break-word;
      font-family: inherit;
      font-size: 13px;
    }
    ul {
      margin: 8px 0 8px 20px;
    }
    li {
      margin-bottom: 4px;
    }
    .totals-section {
      width: 50%;
      margin: 12px 0 16px auto;
      break-inside: avoid;
      break-before: avoid;
    }
    .totals-label {
      font-weight: bold;
      font-size: 10px;
      color: ${accentColor};
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 2px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      padding: 4px 0;
      font-size: 13px;
      border-bottom: 1px solid #eee;
    }
    .totals-row.summary {
      font-size: 15px;
      font-weight: bold;
      border-bottom: 2px solid #333;
      padding-top: 6px;
    }
    .totals-amount {
      text-align: right;
      min-width: 120px;
    }
    .totals-row.totals-converted {
      color: #555;
      font-style: italic;
    }
    .totals-row.totals-converted-rate {
      justify-content: flex-end;
      border-bottom: none;
      padding-top: 0;
    }
    .totals-note {
      font-size: 11px;
      color: #777;
    }
    .option-group {
      margin-top: 16px;
    }
    .option-group-heading {
      font-weight: bold;
      font-size: 14px;
      margin-bottom: 4px;
      break-after: avoid;
    }
    .option-group-heading .accepted-badge {
      font-weight: normal;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-left: 8px;
    }
    .warnings-section {
      margin-top: 8px;
      padding: 8px;
      background: #fff9f0;
      border-left: 3px solid #ff9800;
      border-radius: 2px;
    }
    .warning-item {
      font-size: 11px;
      color: #e65100;
      margin-bottom: 4px;
    }
    .payment-section {
      display: flex;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 16px;
      break-inside: avoid;
    }
    .remit-to-section {
      font-size: 11px;
    }
    .remit-to-name {
      font-weight: bold;
    }
    .legal-mentions {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px solid #ddd;
    }
    .legal-mention-item {
      font-size: 10px;
      color: #555;
      margin-bottom: 2px;
      break-inside: avoid;
    }
    .custom-fields-section {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px solid #ddd;
      break-inside: avoid;
    }
    .custom-fields-heading {
      font-weight: bold;
      font-size: 10px;
      color: ${accentColor};
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 4px;
    }
    .custom-field-item {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      font-size: 12px;
      padding: 2px 0;
    }
    .custom-field-label {
      color: #666;
    }
    .payment-qr-section {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 8px;
      background: #f7f7f7;
      border-radius: 4px;
    }
    .payment-qr-image {
      width: 110px;
      height: 110px;
    }
    .payment-qr-label {
      font-size: 11px;
      color: #555;
    }
    .payment-methods-section {
      flex: 1;
      padding: 8px 12px;
      background: #f7f7f7;
      border-radius: 4px;
    }
    .payment-methods-heading {
      font-size: 11px;
      font-weight: bold;
      color: #333;
      margin-bottom: 4px;
    }
    .payment-method-item {
      margin-bottom: 6px;
    }
    .payment-method-item:last-child {
      margin-bottom: 0;
    }
    .payment-method-label {
      font-size: 11px;
      font-weight: bold;
      color: #333;
    }
    .payment-method-line {
      font-size: 11px;
      color: #555;
    }
    .payment-method-link {
      font-size: 11px;
      color: #1a5fb4;
      word-break: break-all;
    }
  </style>${fontFaceStyleBlock}${templateStyle}
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="header-brand">${logoBlockHtml}</div>
      <div class="document-heading">
        <div class="document-title">${escapeHtml(heading(descriptor.label))}</div>
        ${
          descriptor.numbering
            ? `<div class="document-number">${escapeHtml(instance.displayNumber ?? unnumberedLabel)}</div>`
            : ''
        }
        ${instance.atcud ? `<div class="document-atcud">${escapeHtml(instance.atcud)}</div>` : ''}
        <div class="document-meta">
          ${
            input.printStatus === false
              ? ''
              : `<div><strong>${escapeHtml(strings.status)}:</strong> ${escapeHtml(documentStatus(descriptor.id, instance.status, strings))}</div>`
          }
          ${createdDateHtml}${paymentTermsHtml}${
            input.correctedInvoice
              ? `\n          <div class="corrected-invoice">${strings.correctsInvoice(
                  escapeHtml(input.correctedInvoice.displayNumber ?? strings.issuedWithoutNumber),
                  escapeHtml(correctedIssueDate),
                )}</div>`
              : ''
          }
        </div>
      </div>
    </div>
    <div class="parties">
      <div class="company-info">
        ${recipient ? '<div class="field-label party-label-spacer">&nbsp;</div>' : ''}
        <div class="company-name">${escapeHtml(company.name)}</div>${renderCompanyLaw(company.companyLaw, strings)}
        <div class="company-address">${renderPartyAddress(company)}</div>${renderPartyIdentifiers(company.identifiers, strings)}
      </div>${
        recipient
          ? `
      <div class="recipient-info">
        <div class="field-label">${escapeHtml(recipientLabel)}</div>
        <div class="company-name">${escapeHtml(recipient.name)}</div>
        <div class="company-address">${renderPartyAddress(recipient)}</div>${renderPartyIdentifiers(recipient.identifiers, strings)}
      </div>`
          : ''
      }
    </div>
`;

  const vatNationalCurrencyHtml = input.vatNationalCurrency
    ? renderVatNationalCurrencyRows(input.vatNationalCurrency, strings)
    : '';
  // Never alongside `optionGroups`: a quote with 2+ options prints one totals block per option only.
  const totalsHtml =
    input.totals && !input.optionGroups
      ? `
    <div class="totals-section">
      <div class="totals-label">${escapeHtml(strings.totals)}</div>
${renderTotalsRows(input.totals, strings)}${vatNationalCurrencyHtml}
    </div>
`
      : '';

  // Short values go in one compact grid; tables keep the document's field order; long free text
  // follows the totals so the totals always sit right under the lines they sum.
  const compactItems: string[] = [];
  const blocks: { render: (tail?: string) => string; isTableWithRows: boolean }[] = [];
  const trailingBlocks: string[] = [];
  for (const field of descriptor.fields) {
    // 'hiddenReference' never gets a row at all, set or not (see types.ts's own `entity` doc comment).
    if (field.kind === 'hiddenReference' || field.notPrinted) {
      continue;
    }
    if (field.key === recipient?.fieldKey) {
      continue;
    }

    const value = instance.data[field.key];

    // Same emptiness test as `validate.ts#isMissing`: a 0 or `false` value is not empty.
    if (field.hideWhenEmpty && (value === undefined || value === null || value === '')) {
      continue;
    }

    // A quote with 2+ options prints one labelled table per option, never one flat table mixing them.
    if (field.key === input.optionGroups?.arrayFieldKey && field.kind === 'array') {
      const groupsHtml = renderOptionGroupsField(
        field,
        value,
        input.optionGroups,
        referenceLabels,
        instance.data,
        strings,
        accentColor,
      );
      blocks.push({ render: () => groupsHtml, isTableWithRows: false });
      continue;
    }

    // See `RenderDocumentHtmlInput.resolvedRowSelections`: the selected source rows, as the source's
    // own table, never their ids.
    const resolvedRows = field.kind === 'rowSelection' ? input.resolvedRowSelections?.[field.key] : undefined;
    const renderValue = (tail?: string) =>
      resolvedRows
        ? renderFieldValue(
            resolvedRows.field,
            resolvedRows.rows,
            referenceLabels,
            instance.data,
            strings,
            tail,
          )
        : renderFieldValue(field, value, referenceLabels, instance.data, strings, tail);
    const renderRow = (tail?: string) => `
    <div class="field-row">
      <div class="field-label">${escapeHtml(heading(field.label))}</div>
      <div class="field-value">${renderValue(tail)}</div>
    </div>
`;

    if (resolvedRows || field.kind === 'array') {
      const rows = resolvedRows ? resolvedRows.rows : value;
      blocks.push({ render: renderRow, isTableWithRows: Array.isArray(rows) && rows.length > 0 });
    } else if (COMPACT_FIELD_KINDS.has(field.kind)) {
      compactItems.push(`
      <div class="meta-item">
        <div class="field-label">${escapeHtml(heading(field.label))}</div>
        <div class="field-value">${renderValue()}</div>
      </div>`);
    } else if (field.kind === 'longText') {
      trailingBlocks.push(renderRow());
    } else {
      blocks.push({ render: renderRow, isTableWithRows: false });
    }
  }

  if (compactItems.length > 0) {
    html += `
    <div class="meta-grid">${compactItems.join('')}
    </div>
`;
  }
  // The totals ride inside the last table that has rows, as its closing row: Chromium ignores `break-before: avoid`
  // between a table and the block after it, but honors it between two rows.
  const tailBlock = totalsHtml ? blocks.findLast((block) => block.isTableWithRows) : undefined;
  html += blocks.map((block) => block.render(block === tailBlock ? totalsHtml : '')).join('');
  if (!tailBlock) {
    html += totalsHtml;
  }

  html += trailingBlocks.join('');

  const paymentMethods = input.paymentMethods ?? [];
  const hasPaymentBlock = !!input.paymentQr || paymentMethods.length > 0 || !!input.remitTo;
  if (hasPaymentBlock) {
    html += `
    <div class="payment-section">`;
  }

  if (input.remitTo) {
    html += `
    <div class="remit-to-section">
      <div class="payment-methods-heading">${escapeHtml(strings.remitTo)}</div>
      <div class="remit-to-name">${escapeHtml(input.remitTo.name)}</div>
      <div class="remit-to-address">${renderPartyAddress(input.remitTo)}</div>
    </div>
`;
  }

  if (input.paymentQr) {
    // `src` is escaped so the attribute itself, not the caller, guarantees it cannot be closed early.
    html += `
    <div class="payment-qr-section">
      <img class="payment-qr-image" src="${escapeHtml(input.paymentQr.dataUri)}" alt="SEPA payment QR code" width="130" height="130">
      <div class="payment-qr-label">${escapeHtml(strings.scanToPaySepa)}</div>
    </div>
`;
  }

  if (paymentMethods.length > 0) {
    html += `
    <div class="payment-methods-section">
      <div class="payment-methods-heading">${escapeHtml(strings.paymentMethodsHeading)}</div>
`;
    for (const method of paymentMethods) {
      html += `
      <div class="payment-method-item">
        <div class="payment-method-label">${escapeHtml(method.label)}</div>
`;
      for (const line of method.lines) {
        html += `        <div class="payment-method-line">${escapeHtml(line)}</div>\n`;
      }
      if (method.link) {
        html += `        <div class="payment-method-link">${escapeHtml(method.link)}</div>\n`;
      }
      html += `      </div>\n`;
    }
    html += `    </div>\n`;
  }

  if (hasPaymentBlock) {
    html += `    </div>\n`;
  }

  // Mandatory mentions get their own block, never mixed into the user-editable fields above. Absent
  // or empty prints nothing at all, not an empty frame.
  if (input.legalMentions && input.legalMentions.length > 0) {
    html += `
    <div class="legal-mentions">
`;
    for (const mention of input.legalMentions) {
      html += `      <div class="legal-mention-item">${escapeHtml(mention.text)}</div>\n`;
    }
    html += `    </div>\n`;
  }

  // The company's own custom fields, last on the page; absent or empty prints nothing.
  if (input.customFields && input.customFields.length > 0) {
    html += `
    <div class="custom-fields-section">
      <div class="custom-fields-heading">${escapeHtml(strings.customFieldsHeading)}</div>
`;
    for (const entry of input.customFields) {
      const renderedValue = renderFieldValue(
        entry.field,
        entry.value,
        referenceLabels,
        instance.data,
        strings,
      );
      html += `
      <div class="custom-field-item">
        <span class="custom-field-label">${escapeHtml(entry.field.label)}</span>
        <span>${renderedValue}</span>
      </div>
`;
    }
    html += `    </div>\n`;
  }

  html += `
  </div>
</body>
</html>
`;

  return html;
}
