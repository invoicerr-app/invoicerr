/**
 * The status of one period of one obligation. Only `exported` and `filed` are stored; the other
 * three are read off the calendar and the documents, so nothing has to run on a schedule:
 *   - `due`: no export yet, and the due date has not passed;
 *   - `overdue`: no export yet, and the due date is past;
 *   - `exported`: the latest export still matches the period's documents;
 *   - `changed`: the period's documents differ from what the latest export was built from;
 *   - `filed`: the user marked the latest export as filed, and the documents still match it.
 */
export type StoredPeriodStatus = 'exported' | 'filed';
export type PeriodStatus = 'due' | 'overdue' | 'exported' | 'changed' | 'filed';

export interface LatestPeriodExport {
  status: StoredPeriodStatus;
  sourceHash: string;
}

export function computePeriodStatus(input: {
  /** `YYYY-MM-DD`. */
  today: string;
  /** `YYYY-MM-DD`, the last day the declaration can be filed. */
  dueDate: string;
  latest?: LatestPeriodExport | null;
  /** The fingerprint of the period's documents as they are now. */
  currentHash: string;
}): PeriodStatus {
  if (!input.latest) return input.today > input.dueDate ? 'overdue' : 'due';
  if (input.latest.sourceHash !== input.currentHash) return 'changed';
  return input.latest.status;
}
