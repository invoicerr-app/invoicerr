import { toCsvLine } from '@/utils/csv';
import { decimalsFor } from '@/utils/financial';

import { PeriodExportFile, PeriodExportFormat, PeriodExportInput } from './export-format';

export const GENERIC_CSV_FORMAT_ID = 'generic-csv';

function amountText(amountMinor: number, input: PeriodExportInput): string {
  const { currency, rounding } = input.aggregation;
  const decimals = rounding.to === 'major' ? 0 : decimalsFor(currency);
  return (amountMinor / 10 ** decimalsFor(currency)).toFixed(decimals);
}

/**
 * One header line, then one line per row: the group keys in the obligation's order, the signed amount,
 * the currency and the number of documents behind the row. LF line endings, a final LF, no BOM.
 */
export const genericCsvFormat: PeriodExportFormat = {
  id: GENERIC_CSV_FORMAT_ID,
  build(input: PeriodExportInput): PeriodExportFile {
    const { groupBy, currency } = input.aggregation;
    const lines = [toCsvLine([...groupBy, 'amount', 'currency', 'documents'])];
    for (const row of input.rows) {
      lines.push(
        toCsvLine([
          ...groupBy.map((key) => row.keys[key]),
          amountText(row.amountMinor, input),
          currency,
          String(row.documentCount),
        ]),
      );
    }
    return {
      filename: `${input.obligationId.replace(/[^A-Za-z0-9._-]+/g, '-')}-${input.period.key}-v${input.version}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: `${lines.join('\n')}\n`,
    };
  },
};
