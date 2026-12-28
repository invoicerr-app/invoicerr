import { vi, type Mock } from 'vitest';

import { Response } from 'express';

import { AccountingExportController } from './accounting-export.controller';
import { buildAccountingExport } from './accounting-export.service';

vi.mock('./accounting-export.service');

const res = { setHeader: vi.fn(), send: vi.fn() } as unknown as Response;

describe('AccountingExportController', () => {
  beforeEach(() => {
    (buildAccountingExport as Mock).mockReset().mockResolvedValue('csv');
  });

  it.each([
    ['true', true],
    ['false', false],
    [undefined, false],
  ])('reads includeImported=%s as %s', async (raw, expected) => {
    await new AccountingExportController().exportCsv('company-1', '2026-03-01', '2026-03-31', res, raw);

    expect(buildAccountingExport).toHaveBeenCalledWith('company-1', '2026-03-01', '2026-03-31', expected);
  });
});
