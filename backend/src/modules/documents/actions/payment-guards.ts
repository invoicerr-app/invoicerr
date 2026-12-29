import { BadRequestException } from '@nestjs/common';

/** UTC+14, the earliest timezone on earth: "today" there is the latest date a payer can honestly type. */
const MAX_TIMEZONE_AHEAD_MS = 14 * 60 * 60 * 1000;

/** Refuses a payment no one can have received: nothing once rounded to the currency's minor units,
 *  or dated after today. */
export function assertRecordablePayment(amountMinor: number, paidAt: Date, now: Date = new Date()): void {
  if (!(amountMinor > 0)) {
    throw new BadRequestException('The payment amount must be greater than zero.');
  }
  const latest = new Date(now.getTime() + MAX_TIMEZONE_AHEAD_MS).toISOString().slice(0, 10);
  if (paidAt.getTime() > Date.parse(`${latest}T23:59:59.999Z`)) {
    throw new BadRequestException('The payment date cannot be in the future.');
  }
}
