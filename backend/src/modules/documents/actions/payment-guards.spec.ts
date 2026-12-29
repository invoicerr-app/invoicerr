import { assertRecordablePayment } from './payment-guards';

describe('assertRecordablePayment', () => {
  const now = new Date('2026-12-22T11:00:00Z');

  it('refuses an amount that rounds to zero', () => {
    expect(() => assertRecordablePayment(0, new Date('2026-12-22'), now)).toThrow('greater than zero');
  });

  it('refuses a future date', () => {
    expect(() => assertRecordablePayment(100, new Date('2031-01-01'), now)).toThrow('in the future');
  });

  it('accepts today, including a timezone already on the next day', () => {
    expect(() => assertRecordablePayment(1, new Date('2026-12-22'), now)).not.toThrow();
    expect(() => assertRecordablePayment(1, new Date('2026-12-23'), now)).not.toThrow();
  });
});
