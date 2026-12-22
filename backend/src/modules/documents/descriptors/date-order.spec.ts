import { dateOrderErrors } from './date-order';
import { DocumentFieldDescriptor } from './types';

const fields: DocumentFieldDescriptor[] = [
  { key: 'issueDate', kind: 'date', label: 'Date', required: true },
  { key: 'dueDate', kind: 'date', label: 'Due date', required: true },
];

describe('dateOrderErrors', () => {
  it('refuses a due date before the issue date', () => {
    expect(dateOrderErrors(fields, { issueDate: '2026-12-22', dueDate: '2020-01-01' })).toEqual([
      { key: 'dueDate', message: '"Due date" cannot be before "Date".' },
    ]);
  });

  it('accepts a due date on the issue date or after it', () => {
    expect(dateOrderErrors(fields, { issueDate: '2026-12-22', dueDate: '2026-12-22' })).toEqual([]);
    expect(dateOrderErrors(fields, { issueDate: '2026-12-22', dueDate: '2027-01-21' })).toEqual([]);
  });

  it('leaves missing or malformed dates to the field validators', () => {
    expect(dateOrderErrors(fields, { issueDate: '2026-12-22' })).toEqual([]);
    expect(dateOrderErrors(fields, { issueDate: '2026-12-22', dueDate: '22/12/2020' })).toEqual([]);
  });

  it('does nothing for a type that declares no due date', () => {
    expect(dateOrderErrors([fields[0]], { issueDate: '2026-12-22', dueDate: '2020-01-01' })).toEqual([]);
  });
});
