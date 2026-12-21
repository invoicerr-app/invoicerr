import { decimalsFor } from '@/utils/financial';

import {
  PeriodExportFile,
  PeriodExportFormat,
  PeriodExportInput,
  PeriodExportRefusedError,
} from './export-format';

export const ELSTER_ZM_CSV_FORMAT_ID = 'elster-zm-csv-v3';

/** More lines than the ELSTER import takes in one file. */
export class ZmRowLimitExceededError extends PeriodExportRefusedError {}
/** A row the import would reject: a buyer VAT ID it cannot read, or a supply kind it has no code for. */
export class ZmRowNotImportableError extends PeriodExportRefusedError {}
/** A period with nothing to list: the import needs at least one line. */
export class ZmNoRowsError extends PeriodExportRefusedError {}

export const ZM_MAX_ROWS = 1500;

// Layout per "CSV-Format der Import-Datei im BZSt-Verfahren Zusammenfassende Meldung"
// (https://download.elster.de/bop/importsheet/Benutzeranleitung_ZM_Import.pdf), dated 2015: the version and the row limit are unverified.
const VERSION_LINE = '#v3.0';
const HEADER_LINE = 'Laenderkennzeichen,USt-IdNr.,Betrag(EUR), Art der Leistung';

const KIND_CODE: Record<string, string> = { goods: 'L', service: 'S' };
const VAT_ID = /^([A-Z]{2})([A-Z0-9]{5,12})$/;

function rowLine(keys: Record<string, string>, amountMinor: number, currency: string): string {
  const vatId = (keys.buyerVatId ?? '').replace(/[\s.-]/g, '').toUpperCase();
  const match = VAT_ID.exec(vatId);
  if (!match) {
    throw new ZmRowNotImportableError(
      `The buyer VAT ID "${keys.buyerVatId}" is not a country code and 5 to 12 letters or digits.`,
    );
  }
  const kind = KIND_CODE[keys.supplyKind];
  if (!kind) {
    throw new ZmRowNotImportableError(`The supply kind "${keys.supplyKind}" has no ZM code.`);
  }
  const whole = amountMinor / 10 ** decimalsFor(currency);
  return `${match[1]},${match[2]},${whole === 0 ? 0 : whole},${kind}`;
}

/**
 * Version line, header line, then one line per buyer VAT ID and kind of supply: country code, VAT
 * number, net amount in whole euros (minus sign for a negative sum), kind (L goods, S services). The
 * rows arrive already rounded to whole euros by the obligation's aggregation. UTF-8; the content is
 * plain ASCII, so it is also the ISO 8859-15 the import documents.
 */
export const elsterZmCsvFormat: PeriodExportFormat = {
  id: ELSTER_ZM_CSV_FORMAT_ID,
  build(input: PeriodExportInput): PeriodExportFile {
    if (input.rows.length === 0) throw new ZmNoRowsError('The period has no line to list in a ZM.');
    if (input.rows.length > ZM_MAX_ROWS) {
      throw new ZmRowLimitExceededError(
        `The period has ${input.rows.length} ZM lines and the ELSTER import takes at most ${ZM_MAX_ROWS} in one file.`,
      );
    }
    const { currency, rounding } = input.aggregation;
    if (rounding.to !== 'major') {
      throw new ZmRowNotImportableError('The ZM import takes whole euros: round to the major unit.');
    }
    const lines = input.rows.map((row) => rowLine(row.keys, row.amountMinor, currency));
    return {
      filename: `${input.obligationId.replace(/[^A-Za-z0-9._-]+/g, '-')}-${input.period.key}-v${input.version}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: `${[VERSION_LINE, HEADER_LINE, ...lines].join('\n')}\n`,
    };
  },
};
