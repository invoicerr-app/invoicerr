/**
 * Fetch-based HTTP client adapter for the KSeF client.
 * Wraps the global `fetch` with timeout and retry logic.
 */
import { sleep } from '@/lib/sleep';
import { backoffDelayMs, readResponseBody } from '@/modules/documents/transports/http-retry';
import { KsefHttpClient, HttpRequest, HttpResponse } from './ksef-client';

export interface FetchHttpClientOpts {
  /** Request timeout in ms (default: 30_000). */
  timeoutMs?: number;
  /** Max retries on 5xx / network errors (default: 3). */
  maxRetries?: number;
}

const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_MAX_RETRIES = 3;

/** The `fetch` options of one KSeF request: a JSON body, and its content type, unless it is a GET. */
function fetchOptions(req: HttpRequest, signal: AbortSignal): RequestInit {
  const hasBody = req.body !== undefined && req.method !== 'GET';
  const headers: Record<string, string> = {};
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }
  if (req.headers) {
    Object.assign(headers, req.headers);
  }

  const fetchOpts: RequestInit = { method: req.method, headers, signal };
  if (hasBody) {
    fetchOpts.body = JSON.stringify(req.body);
  }
  return fetchOpts;
}

export class FetchKsefHttpClient implements KsefHttpClient {
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(opts: FetchHttpClientOpts = {}) {
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
    this.maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const maxRetries = req.retry === false ? 0 : this.maxRetries;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        // Exponential backoff: 500ms, 1000ms, 2000ms...
        await sleep(backoffDelayMs(attempt));
      }

      const outcome = await this.attemptRequest(req, attempt < maxRetries);
      if ('response' in outcome) return outcome.response;
      lastError = outcome.retryError;
    }
    throw lastError;
  }

  /** One attempt: the response, or the error to retry on when another attempt is left. */
  private async attemptRequest(
    req: HttpRequest,
    canRetry: boolean,
  ): Promise<{ response: HttpResponse } | { retryError: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(req.path, fetchOptions(req, controller.signal));
      clearTimeout(timer);

      const body = await readResponseBody(res);

      // Don't retry client errors (4xx), only 5xx and network errors
      if (res.status >= 500 && canRetry) {
        return { retryError: new Error(`KSeF ${res.status}`) };
      }

      return { response: { status: res.status, body } };
    } catch (err: unknown) {
      clearTimeout(timer);
      if (canRetry) return { retryError: err };
      throw err;
    }
  }
}
