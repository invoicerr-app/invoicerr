import { Logger } from '@nestjs/common';

import { redactLogValue } from './logger/redaction';
import {
  createPdfRenderServer,
  DEFAULT_PDF_RENDERER_PORT,
} from './modules/documents/rendering/pdf-render-server';
import {
  closePdfRenderer,
  renderPdfLocally,
  setPdfRendererLogger,
  warmUpPdfRenderer,
} from './modules/documents/rendering/render-pdf';
import { readIntEnv } from './utils/read-int-env';

/**
 * Bootstrap for the dedicated PDF renderer process (`ROLE=pdf`). The only process that starts a
 * Chromium once the API and the worker are given `PDF_RENDERER_URL`. No Nest application, no
 * database, no Redis: it receives HTML and answers a PDF (`pdf-render-server.ts`).
 *
 * `PDF_RENDERER_PORT` (default 3002), `PDF_RENDERER_TOKEN` (optional bearer token, same value on
 * the callers) and the usual Chromium settings (`PDF_RENDER_CONCURRENCY`, `CHROMIUM_SANDBOX`,
 * `CHROMIUM_EXECUTABLE_PATH`) apply here.
 */
const log = new Logger('PdfRenderer');

function details(options: { details?: Record<string, unknown> }): string {
  return options.details ? ` ${JSON.stringify(redactLogValue(options.details))}` : '';
}

async function bootstrap(): Promise<void> {
  setPdfRendererLogger({
    debug: (message, options) => log.debug(`${message}${details(options)}`),
    warn: (message, options) => log.warn(`${message}${details(options)}`),
    error: (message, options) => log.error(`${message}${details(options)}`),
  });

  let ready = false;
  const server = createPdfRenderServer({
    render: renderPdfLocally,
    isReady: () => ready,
    token: process.env.PDF_RENDERER_TOKEN?.trim() || undefined,
    onError: (message) => log.error(`Render failed: ${message}`),
  });
  if (!process.env.PDF_RENDERER_TOKEN?.trim()) {
    log.warn('PDF_RENDERER_TOKEN is not set: any client that can reach this port can render a PDF.');
  }

  const port = readIntEnv('PDF_RENDERER_PORT', DEFAULT_PDF_RENDERER_PORT);
  server.listen(port, () => log.log(`listening on :${port}`));

  const startedAt = Date.now();
  await warmUpPdfRenderer();
  ready = true;
  log.log(`Chromium ready in ${Date.now() - startedAt}ms`);

  const stop = (signal: string) => {
    log.log(`${signal} received, finishing in-flight renders`);
    ready = false;
    server.close(() => {
      void closePdfRenderer().then(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 20_000).unref();
  };
  process.once('SIGTERM', () => stop('SIGTERM'));
  process.once('SIGINT', () => stop('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('Error during PDF renderer bootstrap:', redactLogValue(err));
  process.exit(1);
});
