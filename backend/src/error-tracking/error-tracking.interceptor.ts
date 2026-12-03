import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { type Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { routeTemplateOf } from '../observability/route-template';
import { ErrorTrackingConsentService } from './consent/error-tracking-consent.service';
import { captureServerError, isErrorTrackingRunning } from './error-tracking';

/**
 * Reports what reaches the client as a 5xx: anything that is not an `HttpException`, and an
 * `HttpException` with a 5xx status. 4xx answers are the API working as intended and stay out of the
 * tracker, and so does anything under `UNTRACKED_PATH_PREFIXES`. The error is rethrown untouched, so Nest still builds the same response.
 */
export function shouldReport(error: unknown): boolean {
  if (error instanceof HttpException) return error.getStatus() >= 500;
  return true;
}

/**
 * Path prefixes never reported, whatever fails there: they serve people outside the account (a client
 * on the portal, a signer or a reader on a public link) or people not signed in yet (sign-in, legal
 * pages). Those people never agreed to anything, and the URL itself carries their access token. A
 * signed-in user who granted consent can still reach some of them (`/api/auth`), so the consent
 * check alone is not enough: these stay out whoever calls them.
 */
const UNTRACKED_PATH_PREFIXES: readonly string[] = [
  '/api/portal',
  '/api/public/signatures',
  '/api/public/documents',
  '/api/auth',
  '/api/legal',
];

export function isUntrackedPath(path: string): boolean {
  const cut = path.search(/[?#]/);
  const bare = (cut === -1 ? path : path.slice(0, cut)).toLowerCase();
  // `/api/auth` also covers `/api/auth-extended`: both are sign-in flows.
  return UNTRACKED_PATH_PREFIXES.some((prefix) => bare === prefix || bare.startsWith(prefix));
}

type HttpRequest = {
  originalUrl?: string;
  url?: string;
  baseUrl?: string;
  route?: { path?: unknown };
  user?: { id?: unknown };
};

/** The HTTP request behind the context; undefined outside HTTP (a queue handler). */
function httpRequest(context: ExecutionContext): HttpRequest | undefined {
  if (typeof context?.getType !== 'function' || context.getType() !== 'http') return undefined;
  return context.switchToHttp().getRequest<HttpRequest>();
}

/** The signed-in user behind the request (set by `AuthGuard`, API keys included), if any. */
function requestUserId(request: HttpRequest | undefined): string | undefined {
  const id = request?.user?.id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * Reports a server error only when the signed-in user who made the request has said yes and the yes
 * still holds (owner's rule, 2026-12-02: nothing is sent without the user's explicit consent). No
 * user (a webhook, an anonymous call, anything outside HTTP), no current grant, or a failed lookup:
 * nothing is sent. The consent is read on every failure, so a withdrawal applies from the next one.
 * The lookup runs after the error is rethrown and never delays or changes the response.
 */
@Injectable()
export class ErrorTrackingInterceptor implements NestInterceptor {
  constructor(private readonly consent: ErrorTrackingConsentService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        const request = httpRequest(context);
        const path = request?.originalUrl ?? request?.url;
        const userId = requestUserId(request);
        if (userId && isErrorTrackingRunning() && shouldReport(error) && !(path && isUntrackedPath(path))) {
          void this.reportIfConsented(error, userId, routeTemplateOf(request));
        }
        return throwError(() => error);
      }),
    );
  }

  private async reportIfConsented(error: unknown, userId: string, route: string | undefined): Promise<void> {
    try {
      if (await this.consent.hasCurrentGrant(userId)) captureServerError(error, { route });
    } catch {
      // Consent unknown (database down): treated as no consent. Reporting must never break a request.
    }
  }
}
