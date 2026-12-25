import { BankStatementFormat } from '../../../../prisma/generated/prisma/client';
import { ParsedStatementLine } from './parse-csv';

export type ImportedLine = Pick<ParsedStatementLine, 'date' | 'amountMinor' | 'label' | 'reference'> & {
  format: BankStatementFormat;
};

/** An OFX line is identified by its FITID (`reference`); any other line by everything it says. */
function signatureOf(line: ImportedLine): string {
  const identity =
    line.format === BankStatementFormat.OFX && line.reference
      ? ['fitid', line.reference]
      : ['row', line.label.trim().toLowerCase(), line.reference ?? ''];
  return JSON.stringify([line.date.toISOString(), line.amountMinor, ...identity]);
}

/**
 * The lines of a file that no earlier statement holds. Occurrences are counted: two identical
 * transactions in the file, one of them already imported, leave one to import.
 */
export function withoutAlreadyImported(
  parsed: readonly ParsedStatementLine[],
  imported: readonly ImportedLine[],
  format: BankStatementFormat,
): ParsedStatementLine[] {
  const remaining = new Map<string, number>();
  for (const line of imported) {
    const signature = signatureOf(line);
    remaining.set(signature, (remaining.get(signature) ?? 0) + 1);
  }
  return parsed.filter((line) => {
    const signature = signatureOf({ ...line, format });
    const count = remaining.get(signature) ?? 0;
    if (count === 0) return true;
    remaining.set(signature, count - 1);
    return false;
  });
}
