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
