import { timingSafeEqual } from 'node:crypto';
import * as http from 'node:http';

import { RemoteRenderOptions } from './remote-pdf-renderer';

/**
 * HTTP surface of the dedicated PDF renderer (`ROLE=pdf`, `pdf-renderer.ts`):
 *  - `POST /render` with `{ "html": string, "footerText"?: string }` answers the PDF bytes;
 *  - `GET /healthz` answers 200 while the process is up (liveness);
 *  - `GET /readyz` answers 200 once Chromium is launched, 503 before (readiness).
 *
 * The HTML comes from the API or the worker, which built it from the database; this process has no
 * database, no Redis and no secrets. With `PDF_RENDERER_TOKEN` set, every render must carry it as a
 * bearer token.
 */

export const DEFAULT_PDF_RENDERER_PORT = 3002;
export const DEFAULT_PDF_RENDERER_MAX_BODY_BYTES = 20 * 1024 * 1024;

export interface PdfRenderServerOptions {
  render: (html: string, options: RemoteRenderOptions) => Promise<Buffer>;
  isReady: () => boolean;
  token?: string;
  maxBodyBytes?: number;
  onError?: (message: string) => void;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createPdfRenderServer(options: PdfRenderServerOptions): http.Server {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_PDF_RENDERER_MAX_BODY_BYTES;

  return http.createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof Error ? error.message : String(error);
      if (status >= 500) options.onError?.(message);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(message);
    });
  });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0];

    if (req.method === 'GET' && path === '/healthz') {
      sendJson(res, 200, { status: 'ok' });
      return;
    }
    if (req.method === 'GET' && path === '/readyz') {
      const ready = options.isReady();
      sendJson(res, ready ? 200 : 503, { status: ready ? 'ready' : 'starting' });
      return;
    }
    if (path !== '/render') throw new HttpError(404, 'Not found');
    if (req.method !== 'POST') throw new HttpError(405, 'Use POST');
    if (options.token && !bearerMatches(req.headers.authorization, options.token)) {
      throw new HttpError(401, 'Missing or wrong bearer token');
    }

    const body = await readBody(req, maxBodyBytes);
    const { html, footerText } = parseRenderRequest(body);
    const pdf = await options.render(html, footerText ? { footerText } : {});
    res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': pdf.length });
    res.end(pdf);
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function bearerMatches(header: string | undefined, token: string): boolean {
  const presented = Buffer.from(header?.startsWith('Bearer ') ? header.slice(7) : '');
  const expected = Buffer.from(token);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        // Drained, not destroyed: the client still gets the 413 instead of a reset connection.
        req.removeAllListeners('data');
        req.resume();
        reject(new HttpError(413, `Body larger than ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseRenderRequest(body: Buffer): { html: string; footerText?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Body is not JSON');
  }
  const { html, footerText } = (parsed ?? {}) as { html?: unknown; footerText?: unknown };
  if (typeof html !== 'string' || html.length === 0) {
    throw new HttpError(400, '"html" must be a non-empty string');
  }
  if (footerText !== undefined && typeof footerText !== 'string') {
    throw new HttpError(400, '"footerText" must be a string');
  }
  return { html, ...(footerText && { footerText }) };
}
