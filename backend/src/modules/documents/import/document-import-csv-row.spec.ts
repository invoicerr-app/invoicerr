import { buildImportInputFromCsvRow } from './document-import-csv-row';

const FILES = { 'a.pdf': { fileRef: 'ref-1', fileName: 'a.pdf', mime: 'application/pdf' } };

function lineFromRow(lineSupplyType?: string) {
  const input = buildImportInputFromCsvRow(
    'company-1',
    'invoice',
    { rowNumber: 2, originalFileName: 'a.pdf', lineDescription: 'Consulting', lineSupplyType },
    FILES as never,
  );
  return (input.data.lines as Record<string, unknown>[])[0];
}

describe('CSV import row, supply type column', () => {
  it('carries the declared supply type onto the line', () => {
    expect(lineFromRow(' services ')).toMatchObject({ supplyType: 'SERVICES' });
  });

  it('leaves the line without one when the cell is empty', () => {
    expect(lineFromRow('')).not.toHaveProperty('supplyType');
  });
});
