/** FA(3) rate codes (`P_12`), their summary fields and the legal basis of an exempt line. */
import { localizedMention } from '../../tax/tax-engine';
import { defaultVatRateCatalog } from '../../vat-rates/registry';
import { SemanticBuildError } from '../semantic/build-semantic-invoice';
import { NationalLine } from './national-lines';

/** FA(3) rate-bucket grouping, carried over from fa-vat.ts (see `fa3-provider.ts`'s header). */
export function summaryBucket(ratePercent: number): '23' | '8' | '5' | null {
  if (ratePercent === 23 || ratePercent === 22) return '23';
  if (ratePercent === 8 || ratePercent === 7) return '8';
  if (ratePercent === 5) return '5';
  return null;
}

/** Summary field of each untaxed `P_12` code, in the order the XSD declares them. */
export const UNTAXED_SUMMARY_FIELDS = [
  ['0 KR', 'P_13_6_1'],
  ['0 WDT', 'P_13_6_2'],
  ['0 EX', 'P_13_6_3'],
  ['zw', 'P_13_7'],
  ['np I', 'P_13_8'],
  ['np II', 'P_13_9'],
  ['oo', 'P_13_10'],
] as const;

function catalogRate(line: NationalLine, formatCountry: string) {
  return defaultVatRateCatalog.ratesFor(formatCountry).find((rate) => rate.id === line.rawVatRate);
}

/** `P_12` of a line with no VAT. The engine's category decides; without one the sale is domestic and
 *  the catalog entry tells an exemption from a 0 % rate. */
function untaxedRateCode(line: NationalLine, buyerCountry: string, formatCountry: string): string {
  switch (line.taxCategory) {
    case 'K':
      return '0 WDT';
    case 'G':
      return '0 EX';
    case 'AE':
      // "oo" is the domestic reverse charge; a service taxed where the foreign buyer is stays "np II".
      return buyerCountry === formatCountry ? 'oo' : 'np II';
    case 'O':
      return 'np I';
    case 'E':
      return 'zw';
    case 'Z':
      return '0 KR';
    default:
      return catalogRate(line, formatCountry)?.category === 'EXEMPT' ? 'zw' : '0 KR';
  }
}

/** FA(3) per-line `P_12` rate code. */
export function lineRateCode(line: NationalLine, buyerCountry: string, formatCountry: string): string {
  const rate = line.vatRatePercent;
  if (rate === 0) return untaxedRateCode(line, buyerCountry, formatCountry);
  if (rate !== null && summaryBucket(rate)) return String(rate);
  throw new SemanticBuildError(
    `FA(3) cannot declare line ${line.index + 1}: VAT rate "${rate ?? 'none'}" has no P_12 code here.`,
  );
}

/** The provision an exempt line rests on. Refused when unknown: P_19 cannot be declared without it. */
export function exemptionBasis(
  line: NationalLine,
  row: Record<string, unknown>,
  formatCountry: string,
): string {
  const rate = catalogRate(line, formatCountry);
  if (rate?.exemptionBasis) return rate.exemptionBasis;
  // A seller exempt as a whole is resolved by the tax engine, which leaves no catalog rate on the line.
  const franchise = localizedMention('franchise', formatCountry);
  if (franchise && line.exemptionReason === franchise.text) {
    const fixed = defaultVatRateCatalog.ratesFor(formatCountry).find((entry) => entry.exemptionBasis);
    if (fixed?.exemptionBasis) return fixed.exemptionBasis;
  }
  const field = rate?.exemptionBasisField;
  const stated = field && typeof row[field] === 'string' ? (row[field] as string).trim() : '';
  if (stated) return stated;
  throw new SemanticBuildError(
    `FA(3) cannot declare line ${line.index + 1} as exempt: the legal basis of the exemption is unknown.` +
      (field ? ' Fill in the "Exemption legal basis" field of that line.' : ''),
  );
}
