import { timingSafeEqual } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

import { type MetricsConfig, resolveMetricsConfig } from './observability-config';
import { routeTemplateOf } from './route-template';

const metricsRegistry = new Registry();

const httpRequestDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration, by method, route template and status code.',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [metricsRegistry],
});

const httpServerErrors = new Counter({
  name: 'invoicerr_http_server_errors_total',
  help: 'HTTP responses with a 5xx status, by method and route template.',
  labelNames: ['method', 'route'] as const,
  registers: [metricsRegistry],
});

const natsJobRecordsBytes = new Gauge({
  name: 'invoicerr_nats_job_records_bytes',
  help: 'Size on the NATS server of the job-records bucket, read by the retention pass.',
  registers: [metricsRegistry],
});

const natsJobRecords = new Gauge({
  name: 'invoicerr_nats_job_records',
  help: 'Job records kept in the NATS job-records bucket, read by the retention pass.',
  registers: [metricsRegistry],
});

const schematronValidationDuration = new Histogram({
  name: 'invoicerr_schematron_validation_duration_seconds',
  help: 'Synchronous Schematron validation time of one document, by ruleset and result cache outcome.',
  labelNames: ['ruleset', 'cache'] as const,
  buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metricsRegistry],
});

let defaultMetricsStarted = false;

/** Process and runtime metrics (CPU, memory, event loop lag, GC, start time) for one process. */
export function startDefaultMetrics(serviceName: string): void {
  if (defaultMetricsStarted) return;
  defaultMetricsStarted = true;
  metricsRegistry.setDefaultLabels({ service: serviceName });
  collectDefaultMetrics({ register: metricsRegistry });
}

/**
 * The route TEMPLATE, never the raw path: one label value per id would also grow the series count
 * without bound.
 */
export function routeLabel(req: Pick<Request, 'baseUrl' | 'route'>): string {
  return routeTemplateOf(req) ?? 'unmatched';
}

export function recordHttpRequest(method: string, route: string, statusCode: number, seconds: number): void {
  const status = String(statusCode);
  httpRequestDuration.observe({ method, route, status_code: status }, seconds);
  if (statusCode >= 500) httpServerErrors.inc({ method, route });
}

export function recordNatsJobRecordsBucket(bytes: number, records: number): void {
  natsJobRecordsBytes.set(bytes);
  natsJobRecords.set(records);
}

export function recordSchematronValidation(ruleset: string, cache: 'hit' | 'miss', seconds: number): void {
  schematronValidationDuration.observe({ ruleset, cache }, seconds);
}

export function httpMetricsMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    res.once('finish', () => {
      const seconds = Number(process.hrtime.bigint() - start) / 1e9;
      recordHttpRequest(req.method, routeLabel(req), res.statusCode, seconds);
    });
    next();
  };
}

const BEARER_SCHEME = 'bearer';

/**
 * The token of an `Authorization: Bearer <token>` header, or undefined.
 * Parsed without a regular expression: the header is caller-controlled, and a
 * pattern like `\s+(.+)` backtracks quadratically on a long run of spaces.
 */
export function bearerToken(authorization: string | undefined): string | undefined {
  if (!authorization) return undefined;
  if (authorization.slice(0, BEARER_SCHEME.length).toLowerCase() !== BEARER_SCHEME) return undefined;
  const rest = authorization.slice(BEARER_SCHEME.length);
  // The scheme must be followed by whitespace, so "Bearerabc" is not a token.
  if (rest.length === 0 || rest.trimStart().length === rest.length) return undefined;
  const token = rest.trim();
  return token.length > 0 ? token : undefined;
}

function tokenMatches(expected: string, authorization: string | undefined): boolean {
  const token = bearerToken(authorization);
  if (token === undefined) return false;
  const given = Buffer.from(token);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

export interface MetricsResponse {
  status: 200 | 401 | 404;
  contentType: string;
  body: string;
}

/** Shared by the API controller and the worker's health server, so both apply the same gate. */
export async function renderMetrics(
  authorization: string | undefined,
  config: MetricsConfig = resolveMetricsConfig(),
): Promise<MetricsResponse> {
  if (!config.enabled) return { status: 404, contentType: 'text/plain', body: 'Not Found' };
  if (config.token && !tokenMatches(config.token, authorization)) {
    return { status: 401, contentType: 'text/plain', body: 'Unauthorized' };
  }
  return { status: 200, contentType: metricsRegistry.contentType, body: await metricsRegistry.metrics() };
}
