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
  /** `undefined` when the line's article is unknown, which only matters when grouping by supply kind. */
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

interface Contribution {
  keys: Record<string, string>;
  amountMinor: number;
}

/** What one document adds to the rows, or the reason it cannot be counted. */
function contributionsOf(
  document: AggregationDocument,
  aggregation: ObligationAggregation,
): Contribution[] | string {
  const buyerKeys: Record<string, string> = {};
  for (const key of aggregation.groupBy) {
    if (key === 'buyerVatId') {
      if (!document.buyerVatId?.trim()) return 'The buyer has no VAT number on this document.';
      buyerKeys[key] = document.buyerVatId.trim();
    } else if (key === 'buyerCountryCode') {
      if (!document.buyerCountryCode?.trim()) return 'The buyer country cannot be resolved.';
      buyerKeys[key] = document.buyerCountryCode.trim().toUpperCase();
    }
  }

  const bySupplyKind = aggregation.groupBy.includes('supplyKind');

  if (document.currency !== aggregation.currency) {
    const frozen = document.frozenConversion;
    if (!frozen || frozen.currency !== aggregation.currency) {
      return (
        `The document is in ${document.currency} and this obligation is counted in ${aggregation.currency}; ` +
        'no conversion is stored on the document and none is guessed.'
      );
    }
    if (bySupplyKind) {
      return 'The stored conversion covers the whole document, so it cannot be split by supply kind.';
    }
    const { taxableMinor, vatMinor } = frozen;
    let amount: number | undefined;
    if (aggregation.amountField === 'net') amount = taxableMinor ?? undefined;
    else if (aggregation.amountField === 'vat') amount = vatMinor ?? undefined;
    else if (taxableMinor != null && vatMinor != null) amount = taxableMinor + vatMinor;
    if (amount === undefined) {
      return `The stored conversion does not hold the ${aggregation.amountField} amount this obligation counts.`;
    }
    return [{ keys: buyerKeys, amountMinor: document.sign * amount }];
  }

  const contributions: Contribution[] = [];
  for (const line of document.lines) {
    const keys = { ...buyerKeys };
    if (bySupplyKind) {
      if (!line.nature) return 'A line has no article, so its supply kind (goods or services) is unknown.';
      keys.supplyKind = line.nature;
    }
    contributions.push({ keys, amountMinor: document.sign * amountOf(line, aggregation.amountField) });
  }
  return contributions;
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
