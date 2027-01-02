/**
 * The pure aggregation behind a period declaration: the issued documents of one period, grouped,
 * summed, converted only where a frozen conversion allows it, and rounded, all as the obligation's own
 * `aggregation` block says (`obligation-v2.ts`). It reads no database and no clock, so the same
 * documents always give the same rows.
 *
 * A document that cannot be counted without guessing is never dropped and never guessed: it comes
 * back in `undetermined` with its reason, and the export refuses until none is left.
 */
import { createHash } from 'node:crypto';

import { byCodeUnit } from '@/lib/compare';
import { decimalsFor } from '@/utils/financial';

import {
  AggregationAmountField,
  AggregationGroupKey,
  AggregationRoundingMethod,
  ObligationAggregation,
} from '../obligation-v2';

export interface AggregationLine {
  /**
   * `undefined` when neither an article nor a declared supply type gives it, which only matters when
   * grouping by supply kind.
   */
  nature?: 'goods' | 'service';
  netMinor: number;
  vatMinor: number;
  grossMinor: number;
}

/** A conversion stored on the document when it was issued, in `currency`'s minor units. */
export interface FrozenConversion {
  currency: string;
  taxableMinor?: number | null;
  vatMinor?: number | null;
}

export interface AggregationDocument {
  documentId: string;
  /** What the user knows the document by: its number. */
  label: string;
  /** `-1` for a credit note, `1` otherwise. */
  sign: 1 | -1;
  currency: string;
  buyerVatId?: string;
  buyerCountryCode?: string;
  lines: AggregationLine[];
  frozenConversion?: FrozenConversion;
}

export interface UndeterminedDocument {
  documentId: string;
  label: string;
  reason: string;
}

/** What one period holds before aggregation: counted documents, and those already undetermined. */
export interface PeriodSource {
  documents: AggregationDocument[];
  undetermined: UndeterminedDocument[];
}

export interface AggregatedRow {
  /** One value per `groupBy` key. */
  keys: Record<string, string>;
  /** Signed sum in the obligation currency's minor units, rounded as the obligation says. */
  amountMinor: number;
  documentCount: number;
}

export interface AggregationResult {
  rows: AggregatedRow[];
  undetermined: UndeterminedDocument[];
}

function amountOf(line: AggregationLine, field: AggregationAmountField): number {
  if (field === 'net') return line.netMinor;
  if (field === 'vat') return line.vatMinor;
  return line.grossMinor;
}

/** The sum rounded to `target`, as integer minor units. `half-up` is half away from zero. */
export function roundAmount(
  minor: number,
  currency: string,
  rounding: { to: 'minor' | 'major'; method: AggregationRoundingMethod },
): number {
  if (rounding.to === 'minor') return minor;
  const unit = 10 ** decimalsFor(currency);
  const magnitude = Math.abs(minor);
  const remainder = magnitude % unit;
  const floor = magnitude - remainder;
  let rounded = floor;
  if (rounding.method === 'half-up') {
    rounded = remainder * 2 >= unit ? floor + unit : floor;
  } else if (rounding.method === 'half-even') {
    const floorIsOdd = (floor / unit) % 2 === 1;
    rounded = remainder * 2 > unit || (remainder * 2 === unit && floorIsOdd) ? floor + unit : floor;
  }
  return rounded === 0 ? 0 : Math.sign(minor) * rounded;
}

const UNKNOWN_SUPPLY_KIND =
  'A line has no article and no supply type, so its supply kind (goods or services) is unknown.';

interface Contribution {
  keys: Record<string, string>;
  amountMinor: number;
}

/** Largest remainder first; equal remainders keep line order. */
interface LineRemainder {
  index: number;
  fraction: bigint;
}

function byLargestFraction(a: LineRemainder, b: LineRemainder): number {
  if (a.fraction === b.fraction) return a.index - b.index;
  return a.fraction > b.fraction ? -1 : 1;
}

/**
 * Splits a stored whole-document amount over the document's lines in proportion to each line's own
 * amount, to the minor unit and without losing or adding any: the stored figure stays the total.
 */
function allocateByLine(
  document: AggregationDocument,
  field: AggregationAmountField,
  buyerKeys: Record<string, string>,
  total: number,
): Contribution[] | string {
  if (document.lines.some((line) => !line.nature)) {
    return UNKNOWN_SUPPLY_KIND;
  }
  const weights = document.lines.map((line) => BigInt(Math.max(amountOf(line, field), 0)));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0n);
  if (weightSum === 0n) {
    return total === 0 ? [] : 'The stored conversion cannot be split over lines that carry no amount.';
  }
  const magnitude = BigInt(Math.abs(total));
  const shares = weights.map((weight) => (magnitude * weight) / weightSum);
  let remainder = Number(magnitude - shares.reduce((sum, share) => sum + share, 0n));
  const byRemainder = weights
    .map((weight, index) => ({ index, fraction: (magnitude * weight) % weightSum }))
    .sort(byLargestFraction);
  for (const { index } of byRemainder) {
    if (remainder === 0) break;
    shares[index] += 1n;
    remainder -= 1;
  }
  const sign = total < 0 ? -1 : 1;
  return document.lines.map((line, index) => ({
    keys: { ...buyerKeys, supplyKind: line.nature as string },
    amountMinor: document.sign * sign * Number(shares[index]),
  }));
}

/** The buyer key values a document is grouped under, or the reason one is missing. */
function buyerKeysOf(
  document: AggregationDocument,
  groupBy: AggregationGroupKey[],
): Record<string, string> | string {
  const buyerKeys: Record<string, string> = {};
  for (const key of groupBy) {
    if (key === 'buyerVatId') {
      const vatId = document.buyerVatId?.trim();
      if (!vatId) return 'The buyer has no VAT number on this document.';
      buyerKeys[key] = vatId;
    } else if (key === 'buyerCountryCode') {
      const country = document.buyerCountryCode?.trim();
      if (!country) return 'The buyer country cannot be resolved.';
      buyerKeys[key] = country.toUpperCase();
    }
  }
  return buyerKeys;
}

/** The amount the stored conversion holds for the counted field, or undefined when it does not hold it. */
function frozenAmount(frozen: FrozenConversion, field: AggregationAmountField): number | undefined {
  const { taxableMinor, vatMinor } = frozen;
  if (field === 'net') return taxableMinor ?? undefined;
  if (field === 'vat') return vatMinor ?? undefined;
  if (taxableMinor != null && vatMinor != null) return taxableMinor + vatMinor;
  return undefined;
}

/** Contributions of a document in another currency, from the conversion stored on it. */
function convertedContributions(
  document: AggregationDocument,
  aggregation: ObligationAggregation,
  buyerKeys: Record<string, string>,
  bySupplyKind: boolean,
): Contribution[] | string {
  const frozen = document.frozenConversion;
  if (!frozen || frozen.currency !== aggregation.currency) {
    return (
      `The document is in ${document.currency} and this obligation is counted in ${aggregation.currency}; ` +
      'no conversion is stored on the document and none is guessed.'
    );
  }
  const amount = frozenAmount(frozen, aggregation.amountField);
  if (amount === undefined) {
    return `The stored conversion does not hold the ${aggregation.amountField} amount this obligation counts.`;
  }
  if (!bySupplyKind) return [{ keys: buyerKeys, amountMinor: document.sign * amount }];
  return allocateByLine(document, aggregation.amountField, buyerKeys, amount);
}

/** Contributions of a document in the obligation's own currency, one per line. */
function lineContributions(
  document: AggregationDocument,
  field: AggregationAmountField,
  buyerKeys: Record<string, string>,
  bySupplyKind: boolean,
): Contribution[] | string {
  const contributions: Contribution[] = [];
  for (const line of document.lines) {
    const keys = { ...buyerKeys };
    if (bySupplyKind) {
      if (!line.nature) return UNKNOWN_SUPPLY_KIND;
      keys.supplyKind = line.nature;
    }
    contributions.push({ keys, amountMinor: document.sign * amountOf(line, field) });
  }
  return contributions;
}

/** What one document adds to the rows, or the reason it cannot be counted. */
function contributionsOf(
  document: AggregationDocument,
  aggregation: ObligationAggregation,
): Contribution[] | string {
  const buyerKeys = buyerKeysOf(document, aggregation.groupBy);
  if (typeof buyerKeys === 'string') return buyerKeys;
  const bySupplyKind = aggregation.groupBy.includes('supplyKind');
  if (document.currency !== aggregation.currency) {
    return convertedContributions(document, aggregation, buyerKeys, bySupplyKind);
  }
  return lineContributions(document, aggregation.amountField, buyerKeys, bySupplyKind);
}

function rowId(keys: Record<string, string>, groupBy: AggregationGroupKey[]): string {
  return groupBy.map((key) => keys[key]).join('\u0000');
}

/** Rows ordered by their key values in `groupBy` order, by code unit, never by locale. */
function compareRows(groupBy: AggregationGroupKey[]) {
  return (a: AggregatedRow, b: AggregatedRow): number => {
    for (const key of groupBy) {
      const delta = byCodeUnit(a.keys[key], b.keys[key]);
      if (delta !== 0) return delta;
    }
    return 0;
  };
}

export function aggregatePeriod(aggregation: ObligationAggregation, source: PeriodSource): AggregationResult {
  const undetermined: UndeterminedDocument[] = [...source.undetermined];
  const groups = new Map<string, { keys: Record<string, string>; sum: number; documents: Set<string> }>();

  for (const document of source.documents) {
    const contributions = contributionsOf(document, aggregation);
    if (typeof contributions === 'string') {
      undetermined.push({ documentId: document.documentId, label: document.label, reason: contributions });
      continue;
    }
    for (const { keys, amountMinor } of contributions) {
      const id = rowId(keys, aggregation.groupBy);
      const group = groups.get(id) ?? { keys, sum: 0, documents: new Set<string>() };
      group.sum += amountMinor;
      group.documents.add(document.documentId);
      groups.set(id, group);
    }
  }

  const rows: AggregatedRow[] = [...groups.values()]
    .map((group) => ({
      keys: group.keys,
      amountMinor: roundAmount(group.sum, aggregation.currency, aggregation.rounding),
      documentCount: group.documents.size,
    }))
    .sort(compareRows(aggregation.groupBy));

  undetermined.sort((a, b) => byCodeUnit(a.documentId, b.documentId));
  return { rows, undetermined };
}

/**
 * A fingerprint of everything a period's file is built from. A document issued, cancelled or priced
 * differently after an export changes it, which is how "changed since export" is told apart from
 * "unchanged" without storing the file.
 */
export function fingerprintSource(source: PeriodSource): string {
  const documents = [...source.documents]
    .sort((a, b) => byCodeUnit(a.documentId, b.documentId))
    .map((document) => [
      document.documentId,
      document.sign,
      document.currency,
      document.buyerVatId ?? null,
      document.buyerCountryCode ?? null,
      document.lines.map((line) => [line.nature ?? null, line.netMinor, line.vatMinor, line.grossMinor]),
      document.frozenConversion
        ? [
            document.frozenConversion.currency,
            document.frozenConversion.taxableMinor ?? null,
            document.frozenConversion.vatMinor ?? null,
          ]
        : null,
    ]);
  const undetermined = source.undetermined
    .map((entry) => [entry.documentId, entry.reason])
    .sort((a, b) => byCodeUnit(a[0], b[0]));
  return createHash('sha256').update(JSON.stringify({ documents, undetermined })).digest('hex');
}
