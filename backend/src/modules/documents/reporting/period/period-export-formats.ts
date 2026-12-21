import { elsterZmCsvFormat } from './elster-zm-csv-format';
import { PeriodExportFormatRegistry } from './export-format';
import { genericCsvFormat } from './generic-csv-format';
import { plVatUe5Format } from './pl-vat-ue-5-format';

/** The formats shipped today. A format for a specific authority is registered here, next to the
 *  generic one, under the export channel id its obligation names. */
export const defaultPeriodExportFormats = new PeriodExportFormatRegistry([
  genericCsvFormat,
  plVatUe5Format,
  elsterZmCsvFormat,
]);
