import { describe, expect, it } from 'vitest';

import { computePeriodStatus } from './period-status';

const base = { dueDate: '2026-04-25', currentHash: 'h1' };

describe('computePeriodStatus', () => {
  it('is due before the due date and on it', () => {
    expect(computePeriodStatus({ ...base, today: '2026-04-02' })).toBe('due');
    expect(computePeriodStatus({ ...base, today: '2026-04-25' })).toBe('due');
  });

  it('is overdue the day after the due date', () => {
    expect(computePeriodStatus({ ...base, today: '2026-04-26' })).toBe('overdue');
  });

  it('is exported while the documents still match the latest export', () => {
    expect(
      computePeriodStatus({ ...base, today: '2026-05-30', latest: { status: 'exported', sourceHash: 'h1' } }),
    ).toBe('exported');
  });

  it('is changed when the documents differ from the latest export, even past the due date', () => {
    expect(
      computePeriodStatus({ ...base, today: '2026-05-30', latest: { status: 'exported', sourceHash: 'h0' } }),
    ).toBe('changed');
  });

  it('is filed once the latest export is marked filed and nothing changed', () => {
    expect(
      computePeriodStatus({ ...base, today: '2026-04-10', latest: { status: 'filed', sourceHash: 'h1' } }),
    ).toBe('filed');
  });

  it('is changed again when a document arrives after filing', () => {
    expect(
      computePeriodStatus({ ...base, today: '2026-04-10', latest: { status: 'filed', sourceHash: 'h0' } }),
    ).toBe('changed');
  });
});
