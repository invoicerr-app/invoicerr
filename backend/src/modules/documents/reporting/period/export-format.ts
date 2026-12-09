/**
 * The seam a period declaration's file is built through. A format is registered under the id of the
 * `export` channel it serves (`obligation-v2.ts`, `channel.id`), receives the aggregated rows plus the
 * period and obligation metadata, and returns the file or refuses by name. It never reads the
 * database, the clock or a country: everything a file needs arrives in `PeriodExportInput`, so a
 * country's own format is one more file registered here and nothing else changes.
 */
import { AggregatedRow } from './aggregate';
import { ObligationAggregation, ObligationPeriod } from '../obligation-v2';

export interface PeriodExportInput {
  obligationId: string;
  /** The export channel id the file is built for: the id this format is registered under. */
  channelId: string;
  period: { kind: ObligationPeriod; key: string; start: string; end: string };
  /** The version the file is stored as, 1 for the first export of the period. */
  version: number;
  /** The obligation's own aggregation block: group keys, currency and rounding of the rows. */
  aggregation: ObligationAggregation;
  rows: AggregatedRow[];
  /** Who declares: the seller's name, its legal identifier when it has one, and its profile values. */
  company: { name: string; legalId?: string; profile: Record<string, string> };
}

export interface PeriodExportFile {
  filename: string;
  mimeType: string;
  content: string;
}

/** A format that cannot build a file for this input, with a reason a person can act on. */
export class PeriodExportRefusedError extends Error {}

export class UnknownPeriodExportFormatError extends Error {}

export interface PeriodExportFormat {
  /** The `export` channel id this format serves. */
  readonly id: string;
  build(input: PeriodExportInput): PeriodExportFile;
}

export class PeriodExportFormatRegistry {
  private readonly formats = new Map<string, PeriodExportFormat>();

  constructor(formats: PeriodExportFormat[] = []) {
    for (const format of formats) this.register(format);
  }

  register(format: PeriodExportFormat): void {
    if (this.formats.has(format.id)) {
      throw new Error(`Period export format "${format.id}" is registered twice.`);
    }
    this.formats.set(format.id, format);
  }

  has(id: string): boolean {
    return this.formats.has(id);
  }

  get(id: string): PeriodExportFormat {
    const format = this.formats.get(id);
    if (!format) {
      throw new UnknownPeriodExportFormatError(
        `No period export format is registered for the export channel "${id}".`,
      );
    }
    return format;
  }
}
