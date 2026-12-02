import type * as SentryNode from '@sentry/node';
import { type ErrorTrackingRole, readErrorTrackingConfig } from './error-tracking-config';
import { scrubEvent } from './scrub-event';

let sentry: typeof SentryNode | null = null;

/**
 * Starts the Sentry-compatible SDK when `SENTRY_DSN` is set, and does nothing otherwise: the SDK is
 * only loaded in that case, so an instance without error tracking pays nothing for it.
 *
 * Starting the SDK sends nothing by itself. The owner's rule (2026-12-02): nothing is sent unless the
 * user has explicitly said yes. So the only thing ever reported is a server error raised while
 * serving a signed-in user whose own grant is current, checked by `ErrorTrackingInterceptor` on every
 * failure. No operator setting replaces that yes. Errors with no consenting user behind them are never
 * sent: crashes, boot failures, queue jobs, webhooks, anonymous requests. That is why there is no
 * uncaught-exception integration and why the worker does not start the SDK at all. Reporting those
 * under a separate, explicit instance-admin agreement would be a new decision of the owner's, not a
 * default.
 *
 * Errors only. Tracing, breadcrumbs and the auto-instrumentation integrations stay off: they would
 * duplicate what the metrics and logs already carry, and every one of them is another place a
 * request detail could leak from. `enableOpenTelemetrySetup` stays false so the SDK never registers
 * a tracer provider competing with an OpenTelemetry exporter. The events it sends must not identify
 * anyone even then (see `scrub-event.ts`).
 */
export function initErrorTracking(role: ErrorTrackingRole): boolean {
  const config = readErrorTrackingConfig(role);
  if (!config || sentry) return sentry !== null;

  // Loaded lazily on purpose, see the function comment.
  const sdk = require('@sentry/node') as typeof SentryNode;
  sdk.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    // The SDK's own collection switches (what `sendDefaultPii: false` used to cover), all off.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    },
    enableOpenTelemetrySetup: false,
    defaultIntegrations: false,
    // No `onUncaughtExceptionIntegration` / `onUnhandledRejectionIntegration`: a crash has no
    // consenting user behind it, see the function comment.
    integrations: [
      sdk.linkedErrorsIntegration(),
      sdk.dedupeIntegration(),
      sdk.eventFiltersIntegration(),
      sdk.functionToStringIntegration(),
    ],
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSendTransaction: () => null,
    beforeSend: (event, hint) => scrubEvent(event, hint),
    initialScope: { tags: { role: config.role } },
  });
  sentry = sdk;
  return true;
}

/** Whether the SDK is running (`SENTRY_DSN` set): lets callers skip the consent lookup when it is not. */
export function isErrorTrackingRunning(): boolean {
  return sentry !== null;
}

/**
 * Reports an error the application caught itself. No-op when error tracking is off. Callers check the
 * user's consent first: this function sends whatever it is given. `route` is the
 * route template (`/api/documents/:id`), never the concrete path, which would carry record ids.
 */
export function captureServerError(error: unknown, context: { route?: string } = {}): void {
  if (!sentry) return;
  if (!context.route) {
    sentry.captureException(error);
    return;
  }
  const route = context.route;
  sentry.withScope((scope) => {
    scope.setTag('route', route);
    sentry?.captureException(error);
  });
}
