import { BadRequestException, type CallHandler, type ExecutionContext, HttpException } from '@nestjs/common';
import { firstValueFrom, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureServerError = vi.fn();
let running = true;
vi.mock('./error-tracking', () => ({
  captureServerError: (e: unknown, context: unknown) => captureServerError(e, context),
  isErrorTrackingRunning: () => running,
}));
// The real service reads Prisma; the interceptor only needs its answer.
vi.mock('./consent/error-tracking-consent.service', () => ({ ErrorTrackingConsentService: class {} }));

import type { ErrorTrackingConsentService } from './consent/error-tracking-consent.service';
import { ErrorTrackingInterceptor, isUntrackedPath, shouldReport } from './error-tracking.interceptor';

describe('shouldReport', () => {
  it('reports unknown errors and 5xx HttpExceptions, not 4xx', () => {
    expect(shouldReport(new Error('boom'))).toBe(true);
    expect(shouldReport(new HttpException('down', 503))).toBe(true);
    expect(shouldReport(new BadRequestException())).toBe(false);
  });
});

describe('isUntrackedPath', () => {
  it('skips the portal, public signature and document links, sign-in and legal pages', () => {
    expect(isUntrackedPath('/api/portal/0123456789abcdef0123456789abcdef/invoices')).toBe(true);
    expect(isUntrackedPath('/api/public/signatures/abc?x=1')).toBe(true);
    expect(isUntrackedPath('/api/public/documents/abc')).toBe(true);
    expect(isUntrackedPath('/api/auth/sign-in/email')).toBe(true);
    expect(isUntrackedPath('/api/auth-extended/session')).toBe(true);
    expect(isUntrackedPath('/api/legal/current')).toBe(true);
  });

  it('leaves the account routes and machine webhooks to the consent check', () => {
    expect(isUntrackedPath('/api/invoices/1')).toBe(false);
    expect(isUntrackedPath('/api/public/payments/stripe/c1/webhook')).toBe(false);
    expect(isUntrackedPath('/api/clients/1/portal-access')).toBe(false);
  });
});

function httpContext(request: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

/** Lets the fire-and-forget consent lookup and report settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('ErrorTrackingInterceptor', () => {
  const hasCurrentGrant = vi.fn<(userId: string) => Promise<boolean>>();
  const consent = { hasCurrentGrant } as unknown as ErrorTrackingConsentService;
  const interceptor = new ErrorTrackingInterceptor(consent);
  const USER = { id: 'user-1' };

  beforeEach(() => {
    captureServerError.mockClear();
    hasCurrentGrant.mockReset();
    hasCurrentGrant.mockResolvedValue(true);
    running = true;
  });

  async function run(error: unknown, context: ExecutionContext = {} as ExecutionContext): Promise<unknown> {
    const next: CallHandler = { handle: () => throwError(() => error) };
    const thrown = await firstValueFrom(interceptor.intercept(context, next)).catch((e: unknown) => e);
    await settle();
    return thrown;
  }

  it('reports the server error of a consenting user and rethrows the same object', async () => {
    const error = new Error('boom');
    expect(await run(error, httpContext({ originalUrl: '/api/invoices/1', user: USER }))).toBe(error);
    expect(hasCurrentGrant).toHaveBeenCalledWith('user-1');
    expect(captureServerError).toHaveBeenCalledWith(error, { route: undefined });
  });

  it('tags the route template, never the concrete path', async () => {
    const error = new Error('boom');
    await run(
      error,
      httpContext({
        originalUrl: '/api/clients/c123',
        baseUrl: '/api/clients',
        route: { path: '/:id' },
        user: USER,
      }),
    );
    expect(captureServerError).toHaveBeenCalledWith(error, { route: '/api/clients/:id' });
  });

  it('sends nothing without a current grant (never asked, refused, withdrawn, expired)', async () => {
    hasCurrentGrant.mockResolvedValue(false);
    const error = new Error('boom');
    expect(await run(error, httpContext({ originalUrl: '/api/invoices/1', user: USER }))).toBe(error);
    expect(hasCurrentGrant).toHaveBeenCalledWith('user-1');
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('stops right after a withdrawal: the consent is read again on every failure', async () => {
    const context = httpContext({ originalUrl: '/api/invoices/1', user: USER });
    await run(new Error('before'), context);
    expect(captureServerError).toHaveBeenCalledTimes(1);
    hasCurrentGrant.mockResolvedValue(false);
    await run(new Error('after withdrawal'), context);
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the consent cannot be read', async () => {
    hasCurrentGrant.mockRejectedValue(new Error('database down'));
    const error = new Error('boom');
    expect(await run(error, httpContext({ originalUrl: '/api/invoices/1', user: USER }))).toBe(error);
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('sends nothing without a signed-in user: anonymous calls, webhooks, non-HTTP contexts', async () => {
    const error = new Error('boom');
    expect(await run(error)).toBe(error);
    await run(error, httpContext({ originalUrl: '/api/public/payments/stripe/c1/webhook' }));
    await run(error, httpContext({ originalUrl: '/api/invoices/1', user: { id: '' } }));
    expect(hasCurrentGrant).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('does not even look the consent up when error tracking is off', async () => {
    running = false;
    await run(new Error('boom'), httpContext({ originalUrl: '/api/invoices/1', user: USER }));
    expect(hasCurrentGrant).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('never reports a failure on the client portal, even for a consenting user', async () => {
    const error = new Error('boom');
    const portal = httpContext({ originalUrl: '/api/portal/0123456789abcdef0123456789abcdef', user: USER });
    expect(await run(error, portal)).toBe(error);
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('rethrows a client error without reporting it', async () => {
    const error = new BadRequestException();
    expect(await run(error, httpContext({ originalUrl: '/api/invoices/1', user: USER }))).toBe(error);
    expect(captureServerError).not.toHaveBeenCalled();
  });
});
