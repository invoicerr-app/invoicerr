import { PeriodExportFormatRegistry } from './export-format';
import { genericCsvFormat } from './generic-csv-format';

/** The formats shipped today. A format for a specific authority is registered here, next to the
 *  generic one, under the export channel id its obligation names. */
export const defaultPeriodExportFormats = new PeriodExportFormatRegistry([genericCsvFormat]);
