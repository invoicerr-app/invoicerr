/**
 * The document templates a company can pick for its PDFs. A template only changes presentation: it
 * adds one stylesheet over the same markup, so every word, legal mention, table and the Factur-X
 * attachment stay exactly what the classic template prints. `classic` adds nothing at all, byte for
 * byte, which is what keeps every existing rendering snapshot valid.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { logger } from '@/logger/logger.service';

export const DOCUMENT_TEMPLATES = [
  { key: 'classic', label: 'Classic' },
  { key: 'atelier', label: 'Atelier' },
  { key: 'original', label: 'Original (v1)' },
] as const;

export type DocumentTemplateKey = (typeof DOCUMENT_TEMPLATES)[number]['key'];

/** The product default. Migration 20261029070000 moved every pre-existing company to it; new companies start on it too. A null template only remains on an image older than 2026-10-29. */
export const NEW_COMPANY_TEMPLATE: DocumentTemplateKey = 'atelier';

export function isDocumentTemplateKey(value: unknown): value is DocumentTemplateKey {
  return typeof value === 'string' && DOCUMENT_TEMPLATES.some((entry) => entry.key === value);
}

const LATIN_RANGE =
  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT_RANGE =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';

const TEMPLATE_FONTS = [
  { family: 'InvoicerrTemplateFigtree', dir: 'figtree', weights: [400, 600] },
  { family: 'InvoicerrTemplateNewsreader', dir: 'newsreader', weights: [400, 500] },
] as const;

let templateFontCss: string | null = null;

/** One `@font-face` rule, or `null` when its file cannot be read (logged, never thrown). */
function fontFaceRule(
  font: (typeof TEMPLATE_FONTS)[number],
  weight: number,
  subset: string,
  range: string,
): string | null {
  const fileName = `${font.dir}-${subset}-${weight}.woff2`;
  try {
    const base64 = readFileSync(join(__dirname, '..', 'fonts', font.dir, fileName)).toString('base64');
    return (
      `@font-face { font-family: "${font.family}"; font-style: normal; font-weight: ${weight}; ` +
      `src: url(data:font/woff2;base64,${base64}) format("woff2"); unicode-range: ${range}; }`
    );
  } catch (err) {
    logger.warn('Document template font file unreadable, falling back to the system font', {
      category: 'documents',
      details: { fileName, message: err instanceof Error ? err.message : String(err) },
    });
    return null;
  }
}

/** Read once per process: the files never change at runtime. A missing file drops that one face
 *  and the system fallback in the stack takes over, never a failed render. */
function templateFontFaceCss(): string {
  if (templateFontCss !== null) return templateFontCss;
  const rules: string[] = [];
  for (const font of TEMPLATE_FONTS) {
    for (const weight of font.weights) {
      for (const [subset, range] of [
        ['latin', LATIN_RANGE],
        ['latin-ext', LATIN_EXT_RANGE],
      ] as const) {
        const rule = fontFaceRule(font, weight, subset, range);
        if (rule !== null) rules.push(rule);
      }
    }
  }
  templateFontCss = rules.join('\n');
  return templateFontCss;
}

const TITLE_STACK = '"InvoicerrTemplateNewsreader", Georgia, "Times New Roman", serif';
const UI_STACK = '"InvoicerrTemplateFigtree", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/**
 * The stylesheet a template adds after the classic one, or an empty string for `classic`. The
 * company's accent tints the information band and the totals box; a font the company picked keeps
 * the body text, the template then only sets titles and figures.
 */
export function templateStyleBlock(
  template: string | null | undefined,
  accentColor: string,
  companyFontStack: string | null,
): string {
  if (!isDocumentTemplateKey(template)) return '';
  return TEMPLATE_STYLES[template](accentColor, companyFontStack);
}

function atelierStyleBlock(accentColor: string, companyFontStack: string | null): string {
  const body = companyFontStack ?? UI_STACK;
  const tint = `color-mix(in srgb, ${accentColor} 9%, white)`;
  return `
  <style data-template-style="atelier">${templateFontFaceCss()}
    body { font-family: ${body}; color: #16242c; font-size: 12.5px; }
    .header { flex-direction: column; border-bottom: none; padding-bottom: 0; margin-bottom: 24px; gap: 18px; }
    .document-heading { margin-left: 0; text-align: left; }
    .document-title { font-family: ${TITLE_STACK}; font-weight: 400; font-size: 44px; line-height: 1; letter-spacing: -0.02em; color: #102330; }
    .document-number { margin-top: 8px; font-size: 13px; color: #4f616c; }
    .document-meta { color: #4f616c; }
    .parties { gap: 40px; margin-bottom: 22px; }
    .company-name { font-size: 14px; font-weight: 600; }
    .company-address, .party-identifiers { color: #4f616c; }
    .field-label, .totals-label, .custom-fields-heading { text-transform: none; letter-spacing: 0; font-weight: 500; font-size: 11px; color: #4f616c; }
    .meta-grid { background: ${tint}; border-radius: 10px; padding: 14px 18px; gap: 10px 20px; margin-bottom: 24px; }
    .meta-grid .field-value { font-weight: 600; }
    thead tr { background: transparent; border-bottom: 1px solid #d9e1e6; }
    th { font-weight: 500; color: #4f616c; font-size: 11px; padding: 8px; }
    tbody tr { border-bottom: 1px solid #e3e9ec; }
    td { padding: 10px 8px; }
    td { font-variant-numeric: tabular-nums; }
    .totals-amount { font-family: ${TITLE_STACK}; font-variant-numeric: tabular-nums lining-nums; font-size: 14px; }
    .totals-section { background: ${tint}; border-radius: 10px; padding: 14px 18px; }
    .totals-row { border-bottom: none; padding: 5px 0; }
    .totals-row.summary { border-top: 1px solid #c9d3d9; border-bottom: none; margin-top: 6px; padding-top: 12px; align-items: baseline; }
    .totals-row.summary .totals-amount { font-size: 26px; font-weight: 500; }
    .payment-section { box-sizing: border-box; width: 100%; align-items: center; gap: 22px; border: 1px solid #d9e1e6; border-radius: 10px; padding: 16px 20px; }
    .payment-qr-section, .payment-methods-section { background: none; border: none; border-radius: 0; padding: 0; }
    .payment-qr-section { flex-direction: column; align-items: flex-start; gap: 6px; }
    .payment-qr-image { width: 96px; height: 96px; }
    .payment-methods-heading { font-size: 12px; font-weight: 600; }
    .legal-mentions, .custom-fields-section { border-top: 1px solid #e3e9ec; }
    .legal-mention-item { color: #4f616c; }
    .option-group-heading { font-family: ${TITLE_STACK}; font-weight: 500; font-size: 16px; }
    .option-group-heading .accepted-badge { text-transform: none; letter-spacing: 0; }
  </style>`;
}

/** The v1.x default font: Arial, with the usual metric-compatible fallbacks. */
const ORIGINAL_STACK = 'Arial, "Liberation Sans", Helvetica, sans-serif';
/** The v1.x default secondary colour, used behind the table header and the grand total. */
const ORIGINAL_BAND = '#64748b';

/**
 * The look of the v1.x PDFs (issue #556): logo and document title side by side above the two
 * parties, plain labels, a table with a slate header and roomy ruled rows, the grand total on a
 * slate band and the payment details in a grey box with an accent rule on the left. It is still
 * the v2 markup underneath, so every legal mention, identifier and the Factur-X data stay in.
 */
function originalStyleBlock(accentColor: string, companyFontStack: string | null): string {
  const body = companyFontStack ?? ORIGINAL_STACK;
  return `
  <style data-template-style="original">
    body { font-family: ${body}; color: #333; font-size: 13px; }
    .header { display: grid; grid-template-columns: 1fr 1fr; column-gap: 40px; border-bottom: none; padding-bottom: 0; margin-bottom: 30px; }
    .logo { max-height: 140px; max-width: 100%; }
    .document-title { font-size: 24px; }
    .document-number, .document-meta, .company-address, .party-identifiers { color: #333; }
    .parties { column-gap: 40px; margin-bottom: 30px; }
    .company-name { font-size: 13px; margin-bottom: 4px; }
    .field-label, .totals-label, .custom-fields-heading { color: #333; text-transform: none; letter-spacing: 0; font-size: 13px; margin-bottom: 4px; }
    .meta-grid { background: none; border-radius: 0; padding: 0; gap: 10px 40px; margin-bottom: 20px; }
    table { margin: 20px 0; }
    thead tr { background: ${ORIGINAL_BAND}; border-bottom: none; }
    th { color: #fff; font-size: 13px; padding: 12px; border-bottom: 1px solid #ddd; }
    td { padding: 12px; }
    tbody tr { border-bottom: 1px solid #ddd; }
    .totals-section { width: 50%; }
    .totals-row { padding: 12px; font-weight: bold; border-bottom: 1px solid #ddd; }
    .totals-row.summary { background: ${ORIGINAL_BAND}; color: #fff; font-size: 13px; border-bottom: none; padding-top: 12px; }
    .totals-row.totals-converted { font-weight: normal; }
    .totals-row.totals-converted-rate { padding: 0 12px 12px; }
    .payment-section { margin-top: 20px; }
    .payment-qr-section, .payment-methods-section { background: #f9f9f9; border-radius: 0; padding: 15px; }
    .payment-methods-section { border-left: 4px solid ${accentColor}; }
    .payment-methods-heading, .payment-method-label, .payment-method-line { font-size: 13px; color: #333; }
    .legal-mentions, .custom-fields-section { margin-top: 30px; }
  </style>`;
}

type TemplateStyleBuilder = (accentColor: string, companyFontStack: string | null) => string;

/** One stylesheet builder per template key: a key added to `DocumentTemplateKey` without an entry
 *  here no longer compiles, instead of silently printing as classic. */
const TEMPLATE_STYLES = {
  classic: () => '',
  atelier: atelierStyleBlock,
  original: originalStyleBlock,
} satisfies Record<DocumentTemplateKey, TemplateStyleBuilder>;
