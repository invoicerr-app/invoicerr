import { AddressInfo } from 'node:net';
import * as http from 'node:http';

import { vi } from 'vitest';

import { createPdfRenderServer, PdfRenderServerOptions } from './pdf-render-server';
import {
  DEFAULT_PDF_RENDERER_TIMEOUT_MS,
  PdfRendererUnavailableError,
  renderPdfRemotely,
  resolvePdfRendererClientConfig,
} from './remote-pdf-renderer';

/**
 * The client (`remote-pdf-renderer.ts`) and the server (`pdf-render-server.ts`) of the dedicated PDF
 * renderer, talking over a real loopback socket. The render itself is a stub: Chromium is covered by
 * `render-pdf.spec.ts` and `render-pdf-pagination.spec.ts`.
 */

const servers: http.Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function start(overrides: Partial<PdfRenderServerOptions> = {}) {
  const render = vi.fn(async (html: string, _options: unknown) => Buffer.from(`%PDF-1.7 ${html}`));
  const server = createPdfRenderServer({ render, isReady: () => true, ...overrides });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, render };
}

function config(url: string, extra: { token?: string; timeoutMs?: number } = {}) {
  return { url, timeoutMs: extra.timeoutMs ?? 5_000, ...(extra.token && { token: extra.token }) };
}

describe('resolvePdfRendererClientConfig', () => {
  it('is null without PDF_RENDERER_URL: the process renders with its own Chromium', () => {
    expect(resolvePdfRendererClientConfig({})).toBeNull();
    expect(resolvePdfRendererClientConfig({ PDF_RENDERER_URL: '  ' })).toBeNull();
  });

  it('reads the URL, the token and the default timeout', () => {
    expect(
      resolvePdfRendererClientConfig({ PDF_RENDERER_URL: 'http://pdf:3002/', PDF_RENDERER_TOKEN: 'secret' }),
    ).toEqual({ url: 'http://pdf:3002', token: 'secret', timeoutMs: DEFAULT_PDF_RENDERER_TIMEOUT_MS });
  });

  it('refuses a URL that is not http(s) and a timeout under one second', () => {
    expect(() => resolvePdfRendererClientConfig({ PDF_RENDERER_URL: 'pdf:3002' })).toThrow(/http/);
    expect(() =>
      resolvePdfRendererClientConfig({ PDF_RENDERER_URL: 'http://pdf:3002', PDF_RENDERER_TIMEOUT_MS: '10' }),
    ).toThrow(/PDF_RENDERER_TIMEOUT_MS/);
  });
});

describe('dedicated PDF renderer, client and server together', () => {
  it('round-trips the HTML and the footer text to the renderer and returns its PDF', async () => {
    const { url, render } = await start();

    const pdf = await renderPdfRemotely(config(url), '<p>invoice</p>', { footerText: 'ATCUD:X-1' });

    expect(pdf.toString('latin1')).toBe('%PDF-1.7 <p>invoice</p>');
    expect(render).toHaveBeenCalledWith('<p>invoice</p>', { footerText: 'ATCUD:X-1' });
  });

  it('accepts a render with the right bearer token and refuses one without it', async () => {
    const { url } = await start({ token: 'renderer-token' });

    const withToken = renderPdfRemotely(config(url, { token: 'renderer-token' }), '<p>ok</p>');
    const withoutToken = renderPdfRemotely(config(url), '<p>no token</p>');
    const wrongToken = renderPdfRemotely(config(url, { token: 'wrong-token!!' }), '<p>x</p>');

    await expect(withToken).resolves.toBeInstanceOf(Buffer);
    await expect(withoutToken).rejects.toThrow(/answered 401/);
    await expect(wrongToken).rejects.toThrow(/answered 401/);
  });

  it('turns a renderer failure into a 503 PdfRendererUnavailableError', async () => {
    const { url } = await start({
      render: vi.fn().mockRejectedValue(new Error('page.setContent: Page crashed')),
    });

    const failure = renderPdfRemotely(config(url), '<p>crash</p>');

    await expect(failure).rejects.toBeInstanceOf(PdfRendererUnavailableError);
    await expect(failure).rejects.toThrow(/answered 500: page\.setContent: Page crashed/);
    const error = await failure.catch((e: PdfRendererUnavailableError) => e);
    expect(error.getStatus()).toBe(503);
  });

  it('gives up after the timeout instead of holding the request forever', async () => {
    const { url } = await start({ render: () => new Promise<Buffer>(() => {}) });

    const slow = renderPdfRemotely(config(url, { timeoutMs: 1_000 }), '<p>slow</p>');

    await expect(slow).rejects.toThrow(/no answer within 1000 ms/);
  });

  it('reports an unreachable renderer by name', async () => {
    const unreachable = renderPdfRemotely(config('http://127.0.0.1:1'), '<p>x</p>');

    await expect(unreachable).rejects.toThrow(/cannot reach PDF_RENDERER_URL/);
  });

  it('refuses an answer that is not a PDF', async () => {
    const { url } = await start({ render: async () => Buffer.from('<html>not a pdf</html>') });

    await expect(renderPdfRemotely(config(url), '<p>x</p>')).rejects.toThrow(/not a PDF/);
  });
});

describe('dedicated PDF renderer, HTTP surface', () => {
  it('answers liveness always, and readiness only once Chromium is up', async () => {
    let ready = false;
    const { url } = await start({ isReady: () => ready });

    expect((await fetch(`${url}/healthz`)).status).toBe(200);
    expect((await fetch(`${url}/readyz`)).status).toBe(503);
    ready = true;
    expect((await fetch(`${url}/readyz`)).status).toBe(200);
  });

  it('rejects a malformed render request with a 400 and never renders it', async () => {
    const { url, render } = await start();

    const notJson = await fetch(`${url}/render`, { method: 'POST', body: 'html' });
    const noHtml = await fetch(`${url}/render`, { method: 'POST', body: JSON.stringify({ html: '' }) });

    expect(notJson.status).toBe(400);
    expect(noHtml.status).toBe(400);
    expect(render).not.toHaveBeenCalled();
  });

  it('answers 413 to a body over the size limit', async () => {
    const { url, render } = await start({ maxBodyBytes: 64 });

    const response = await fetch(`${url}/render`, {
      method: 'POST',
      body: JSON.stringify({ html: 'x'.repeat(1_000) }),
    });

    expect(response.status).toBe(413);
    expect(render).not.toHaveBeenCalled();
  });

  it('answers 404 elsewhere and 405 to a GET on /render', async () => {
    const { url } = await start();

    expect((await fetch(`${url}/`)).status).toBe(404);
    expect((await fetch(`${url}/render`)).status).toBe(405);
  });
});
