/**
 * Where one declaration stands, read from its journal rows. A declaration is one subject: a document,
 * a provider and, for a payment, that payment.
 */
import {
  REPORT_BLOCKED_STATUS_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_MARKED_DONE_STATUS_CODE,
  REPORT_NOT_REQUIRED_STATUS_CODE,
  REPORT_RETRIED_STATUS_CODE,
} from './report-job';

export interface SubjectEvent {
  id: string;
  statusCode: string;
  attempt: number;
  createdAt: Date;
}

const OPEN_CODES: readonly string[] = [
  REPORT_BLOCKED_STATUS_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_RETRIED_STATUS_CODE,
];

/** A person's statement, a "nothing is due", or any answer of the provider itself. */
function settles({ statusCode }: SubjectEvent): boolean {
  if (statusCode === REPORT_MARKED_DONE_STATUS_CODE || statusCode === REPORT_NOT_REQUIRED_STATUS_CODE) {
    return true;
  }
  return !statusCode.startsWith('report:') && !statusCode.startsWith('poll:');
}

/** A retry is journaled before the job it starts, so within one attempt it is always the older row. */
function age(left: SubjectEvent, right: SubjectEvent): number {
  return (
    left.attempt - right.attempt ||
    Number(left.statusCode !== REPORT_RETRIED_STATUS_CODE) -
      Number(right.statusCode !== REPORT_RETRIED_STATUS_CODE) ||
    left.createdAt.getTime() - right.createdAt.getTime()
  );
}

/** The row a person can still act on, or undefined when the declaration is settled or never failed. */
export function openEntryOf<T extends SubjectEvent>(events: T[]): T | undefined {
  if (events.some(settles)) return undefined;
  return events
    .filter((event) => OPEN_CODES.includes(event.statusCode))
    .sort(age)
    .at(-1);
}
