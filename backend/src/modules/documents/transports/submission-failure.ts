import { BadRequestException } from '@nestjs/common';

import { logger } from '@/logger/logger.service';

/**
 * The one way a transport reports that its provider refused or failed a deposit: a warning in the
 * logs, then a 400 whose message names the provider. Shared by every transport that deposits a
 * built file to a provider API, so the log shape and the error text cannot drift between them.
 *
 * The error propagates UNCAUGHT into `deliver()` (see async-send.ts's own header): BullMQ's retries
 * get a chance to run before this ever becomes "send_failed".
 *
 * `logLabel` and `messagePrefix` are usually the same provider name; they differ only where the log
 * already names the provider differently from what the user reads (SuperPDP logs "SuperPDP" but
 * answers "PDP").
 *
 * A function declaration typed `never` (not an arrow) so TypeScript knows the caller's code after
 * the `catch` only runs when the deposit succeeded.
 */
export function failDeposit(
  logLabel: string,
  messagePrefix: string,
  ctx: { companyId: string; documentId: string },
  error: unknown,
): never {
  return failProviderCall('deposit', logLabel, messagePrefix, ctx, error);
}

/**
 * A deposit the provider may have received: sending it again could deposit it twice. BullMQ skips its
 * retries for an error carrying this name, and the record goes to "send_failed" at once.
 */
export class UncertainDepositError extends BadRequestException {
  constructor(message: string) {
    super(message);
    this.name = 'UnrecoverableError';
  }
}

/**
 * `failDeposit` for any verb: KSeF, SdI and SdI via PEC call theirs a "submission", and their log
 * lines and error messages say so. Same log shape, same 400, same `never` contract.
 */
export function failProviderCall(
  verb: 'deposit' | 'submission',
  logLabel: string,
  messagePrefix: string,
  ctx: { companyId: string; documentId: string },
  error: unknown,
): never {
  const message = error instanceof Error ? error.message : String(error);
  logger.warn(`${logLabel} ${verb} failed`, {
    category: 'documents',
    details: { companyId: ctx.companyId, documentId: ctx.documentId, message },
  });
  throw new BadRequestException(`${messagePrefix} ${verb} failed: ${message}`);
}

export function failUncertainDeposit(
  messagePrefix: string,
  ctx: { companyId: string; documentId: string },
  detail: string,
): never {
  const message = `${messagePrefix} deposit failed: to verify, ${detail}`;
  logger.warn(`${messagePrefix} deposit uncertain`, {
    category: 'documents',
    details: { companyId: ctx.companyId, documentId: ctx.documentId, message },
  });
  throw new UncertainDepositError(message);
}
