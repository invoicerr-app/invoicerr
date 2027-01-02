/**
 * Establishes the request-scoped `companyId` (`@/lib/request-context.ts` — read that file's own header
 * first for why this is an Interceptor and not `AuthGuard` itself) for every `Log` write this request
 * triggers, however many services/awaits downstream. Reads `request.companyId`, never re-resolves it:
 * `AuthGuard` (a Guard, and Nest guarantees every Guard runs before every Interceptor) already did that
 * work, for both the session and the API-key path — this must never become a second, divergent source
 * of truth for "which company is this request acting as".
 *
 * `request.companyId` is `undefined` for a `@Public()` route (`AuthGuard` returns early, before ever
 * touching it) — `?? null` is still the right call for that case: it establishes an EXPLICIT `null`
 * context rather than leaving whatever a Node.js worker thread's Async Context happened to hold before
 * (there is no such leftover in practice — a fresh continuation per request — but an explicit context
 * is the honest way to say "no active company" rather than relying on an absence).
 */
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';

import { runWithCompanyId } from '@/lib/request-context';
import { RequestWithUser } from '@/types/request';

@Injectable()
export class CompanyContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    // `next.handle()` must be subscribed inside `runWithCompanyId`, so the handler and every later
    // emission of a stream see the store. Returning that subscription lets an unsubscribe (a closed
    // SSE connection) reach the handler's own teardown.
    return new Observable((subscriber) =>
      runWithCompanyId(request.companyId ?? null, () => next.handle().subscribe(subscriber)),
    );
  }
}
