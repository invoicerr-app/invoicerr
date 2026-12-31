import { openEntryOf, SubjectEvent } from './subject-state';

const at = (id: string, statusCode: string, attempt: number, minute: number): SubjectEvent => ({
  id,
  statusCode,
  attempt,
  createdAt: new Date(Date.UTC(2026, 0, 1, 10, minute)),
});

describe('openEntryOf', () => {
  it('is the failure itself before any retry', () => {
    expect(openEntryOf([at('a', 'report:blocked', 0, 0)])?.id).toBe('a');
  });

  it('is the newest failure after a retry, whatever order the rows come in', () => {
    const events = [
      at('c', 'report:failed', 1, 2),
      at('a', 'report:blocked', 0, 0),
      at('b', 'report:retried', 1, 1),
    ];
    expect(openEntryOf(events)?.id).toBe('c');
  });

  it('is the retry while nothing answered it', () => {
    expect(openEntryOf([at('a', 'report:failed', 0, 0), at('b', 'report:retried', 1, 1)])?.id).toBe('b');
  });

  it.each(['SUBMITTED', 'ACCEPTED', 'report:not-required', 'report:marked-done'])(
    'is nothing once %s is journaled',
    (code) => {
      expect(openEntryOf([at('a', 'report:failed', 0, 0), at('b', code, 0, 1)])).toBeUndefined();
    },
  );
});
