import { ServiceUnavailableException } from '@nestjs/common';

/**
 * Client side of the dedicated PDF renderer (`ROLE=pdf`, `pdf-renderer.ts`). When `PDF_RENDERER_URL`
 * is set, the API and the queue worker send the HTML they built to that process and never start a
 * Chromium of their own, so a renderer crash or a memory spike stays in the renderer's own pod.
 */

export const DEFAULT_PDF_RENDERER_TIMEOUT_MS = 60_000;

export interface PdfRendererClientConfig {
  url: string;
  token?: string;
  timeoutMs: number;
}

export interface RemoteRenderOptions {
  footerText?: string;
}

/** `null` when `PDF_RENDERER_URL` is unset: this process renders with its own Chromium. */
export function resolvePdfRendererClientConfig(
  env: NodeJS.ProcessEnv = process.env,
): PdfRendererClientConfig | null {
  const url = env.PDF_RENDERER_URL?.trim();
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('PDF_RENDERER_URL is not a valid URL (expected e.g. http://invoicerr-pdf:3002).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('PDF_RENDERER_URL must start with http:// or https://.');
  }
  const token = env.PDF_RENDERER_TOKEN?.trim() || undefined;
  return { url: url.replace(/\/+$/, ''), ...(token && { token }), timeoutMs: readTimeoutMs(env) };
}

function readTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env.PDF_RENDERER_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_PDF_RENDERER_TIMEOUT_MS;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < 1_000) {
    throw new Error(
      `PDF_RENDERER_TIMEOUT_MS="${raw}" must be a whole number of milliseconds, at least 1000.`,
    );
  }
  return value;
}

/**
 * Thrown when the renderer cannot be reached, times out or answers with an error. A 503: the
 * request was fine, the rendering capacity was not there, and the client may retry.
 */
export class PdfRendererUnavailableError extends ServiceUnavailableException {
  constructor(reason: string) {
    super({ message: `PDF renderer unavailable: ${reason}`, code: 'PDF_RENDERER_UNAVAILABLE' });
  }
}

export async function renderPdfRemotely(
  config: PdfRendererClientConfig,
  html: string,
  options: RemoteRenderOptions = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer> {
  let response: Response;
  try {
    response = await fetchImpl(`${config.url}/render`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.token && { authorization: `Bearer ${config.token}` }),
      },
      body: JSON.stringify({ html, ...(options.footerText && { footerText: options.footerText }) }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new PdfRendererUnavailableError(
      timedOut
        ? `no answer within ${config.timeoutMs} ms (PDF_RENDERER_TIMEOUT_MS)`
        : `cannot reach PDF_RENDERER_URL (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    const suffix = detail ? `: ${detail}` : '';
    throw new PdfRendererUnavailableError(`renderer answered ${response.status}${suffix}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new PdfRendererUnavailableError('renderer answered something that is not a PDF');
  }
  return bytes;
}
