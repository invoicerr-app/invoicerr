import { existsSync } from 'node:fs';

import { Browser, chromium, Page } from 'playwright-core';

import { logger as defaultLogger } from '@/logger/logger.service';
import { readIntEnv } from '@/utils/read-int-env';

import { renderPdfRemotely, resolvePdfRendererClientConfig } from './remote-pdf-renderer';
import { escapeHtml } from './render-html';

type RendererLogOptions = { category: 'documents'; details?: Record<string, unknown> };

/** The slice of the application logger this module writes to. */
export interface PdfRendererLogger {
  debug(message: string, options: RendererLogOptions): unknown;
  warn(message: string, options: RendererLogOptions): unknown;
  error(message: string, options: RendererLogOptions): unknown;
}

let logger: PdfRendererLogger = defaultLogger;

/**
 * The dedicated renderer process (`pdf-renderer.ts`, `ROLE=pdf`) has no database, so it swaps the
 * application logger, which persists every line to Postgres, for a console one.
 */
export function setPdfRendererLogger(next: PdfRendererLogger): void {
  logger = next;
}

/**
 * HTML->PDF rendering, on `playwright-core` (NOT the full `playwright` package — that one downloads
 * its own browsers on install, hundreds of MB the runtime image doesn't need since it already ships
 * a Chromium; `playwright-core` bundles none and expects the caller to point it at one, see
 * `resolveChromiumExecutablePath` below). `playwright-core` ships a CommonJS build, which matters
 * here specifically: this repo's jest runs `ts-jest` in CJS mode, and `puppeteer` 25+ is pure ESM —
 * merely importing puppeteer 25 would fail to load at module scope, and the import chain
 * `documents.controller -> render-instance-pdf -> render-pdf` drags that import into most of the
 * document test tree. Staying on `playwright-core` (rather than bumping puppeteer, which is why it
 * was pinned at ^24.43.1) keeps that whole tree loadable under the test runner we actually have.
 */

/**
 * Shared browser instance — launched lazily on first call, never closed between renders.
 */
let browserInstance: Browser | null = null;

/** Opening a page costs a renderer process; reusing one makes a render several times cheaper. */
const MAX_RENDERS_PER_PAGE = 200;

interface PooledPage {
  page: Page;
  renders: number;
}

let idlePages: PooledPage[] = [];
let idlePagesBrowser: Browser | null = null;

async function takePage(browser: Browser): Promise<PooledPage> {
  if (idlePagesBrowser !== browser) {
    idlePages = [];
    idlePagesBrowser = browser;
  }
  let pooled = idlePages.pop();
  while (pooled?.page.isClosed()) pooled = idlePages.pop();
  if (pooled) return pooled;
  // JavaScript off: no script, timer or global from one document can survive into the next one.
  return { page: await browser.newPage({ javaScriptEnabled: false }), renders: 0 };
}

function tryReturnToPool(browser: Browser, pooled: PooledPage): boolean {
  if (idlePagesBrowser !== browser || pooled.renders >= MAX_RENDERS_PER_PAGE) return false;
  idlePages.push(pooled);
  return true;
}

/**
 * The in-flight launch, while one is happening — the mutex that closes a real race: without it, two
 * concurrent FIRST renders both observe `browserInstance === null`, and each calls `chromium.launch()`
 * of its own accord. Only the second launch's result ever gets assigned to `browserInstance` (the
 * first assignment is simply overwritten); the first browser process is never referenced again, so
 * nothing ever calls `.close()` on it — it leaks for the entire remaining lifetime of the process.
 * Every caller that arrives while a launch is already running instead awaits THIS promise, so exactly
 * one browser is ever launched for any burst of concurrent first calls. Cleared in `finally` once the
 * launch settles (success or failure) so a transient launch failure doesn't permanently wedge every
 * future render behind one rejected promise — the next call gets a fresh attempt.
 */
let launchPromise: Promise<Browser> | null = null;

/**
 * Conventional install locations for a system Chromium/Chrome, checked in this fixed order only
 * after both env-var overrides below have already come up empty. These are the paths Debian/Ubuntu
 * (`chromium`, `chromium-browser`) and Google's own `.deb` (`google-chrome`, `google-chrome-stable`)
 * packages install to — covering an operator who never set either env var but does have a system
 * browser (e.g. the base image this repo ships, `ghcr.io/invoicerr-app/server-image` — see the root
 * Dockerfile).
 */
const CONVENTIONAL_CHROMIUM_PATHS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
];

/**
 * Resolves which Chromium binary to launch, logging (at debug level) which rule matched. Throws a
 * named, actionable error rather than ever launching with no `executablePath` at all — that would
 * make `playwright-core` search for its OWN bundled browser, which this package deliberately does
 * not ship (see this file's module comment), producing a confusing low-level "browser not found at
 * .cache/ms-playwright/..." error instead of one that names the actual fix. This repo's own
 * discipline for an unresolvable configuration is a named failure over a silent fallback — the same
 * choice `transports/transport-registry.ts` makes for an id nobody registered (a named
 * `UnknownTransportError`, never a silently-guessed transport) — and a PDF renderer that returned an
 * empty or broken buffer instead would be worse than an explicit error, not better.
 *
 * Order matters:
 *  1. `CHROMIUM_EXECUTABLE_PATH` — the current, explicit setting for this engine.
 *  2. `PUPPETEER_EXECUTABLE_PATH` — a backward-compatibility alias, not dead code. Self-hosted
 *     operators run this image with their own compose files and env, set back when puppeteer was the
 *     engine (`Dockerfile` used to export exactly this var). Dropping this branch on an engine swap
 *     would silently break their PDFs on the next image pull, with no diagnostic pointing at why —
 *     so it keeps being honoured for as long as puppeteer's name might still appear in someone's env.
 *  3. Playwright's own browser store (`chromium.executablePath()`) — see
 *     `resolvePlaywrightManagedExecutablePath` below for why this rule exists and why it runs BEFORE
 *     the conventional system paths, not after.
 *  4. The conventional system paths above.
 */
function resolveChromiumExecutablePath(): string {
  const explicit = process.env.CHROMIUM_EXECUTABLE_PATH;
  if (explicit) {
    logger.debug('Chromium resolved via CHROMIUM_EXECUTABLE_PATH', {
      category: 'documents',
      details: { path: explicit },
    });
    return explicit;
  }

  // Backward-compatibility alias — see this function's own header. Keep honouring it.
  const legacy = process.env.PUPPETEER_EXECUTABLE_PATH;
  if (legacy) {
    logger.debug('Chromium resolved via legacy PUPPETEER_EXECUTABLE_PATH', {
      category: 'documents',
      details: { path: legacy },
    });
    return legacy;
  }

  const managed = resolvePlaywrightManagedExecutablePath();
  if (managed) {
    logger.debug("Chromium resolved via playwright-core's own browser store", {
      category: 'documents',
      details: { path: managed },
    });
    return managed;
  }

  for (const candidate of CONVENTIONAL_CHROMIUM_PATHS) {
    if (existsSync(candidate)) {
      logger.debug('Chromium resolved via conventional system path', {
        category: 'documents',
        details: { path: candidate },
      });
      return candidate;
    }
  }

  throw new Error(
    'PDF renderer unavailable: no Chromium executable found. Set CHROMIUM_EXECUTABLE_PATH (or the ' +
      'legacy PUPPETEER_EXECUTABLE_PATH) to a Chromium/Chrome binary, run ' +
      '`npx playwright-core install chromium` to provision one playwright-core already knows how to ' +
      `find, or install a system browser at one of the conventional paths ` +
      `(${CONVENTIONAL_CHROMIUM_PATHS.join(', ')}).`,
  );
}

/**
 * Asks `playwright-core` itself where its own managed Chromium lives — the browser a maintainer or a
 * self-hoster gets by running `npx playwright-core install chromium`, downloaded into
 * `~/.cache/ms-playwright` (or wherever `PLAYWRIGHT_BROWSERS_PATH` relocates that store; honouring
 * that env var is exactly what makes this one rule cover a whole family of setups — a custom cache
 * dir, a CI-restored cache, a container image that pre-fetched browsers — that no number of hard-coded
 * paths below could enumerate). This exists because outside the Docker image (which bakes in a system
 * Chromium and sets `CHROMIUM_EXECUTABLE_PATH` itself, see the Dockerfile) there is no browser at all
 * unless something puts one there: unlike the `puppeteer` this module replaced, `playwright-core`
 * downloads nothing on `npm install`, and a bare-metal/dev checkout has neither env var set nor
 * necessarily a `/usr/bin/chromium`.
 *
 * Placed BEFORE the conventional system-path checks, not after: `chromium.executablePath()` names the
 * exact revision this installed `playwright-core` version was built and tested against, so launching
 * it can never hit the protocol-version mismatch that launching an arbitrary system browser through a
 * raw `executablePath` risks (see this module's own header on why `playwright-core` is pinned in the
 * first place). A system browser is checked only once this more-precise, version-matched answer has
 * come up empty.
 *
 * `executablePath()` does NOT throw when no browser was ever downloaded — measured directly: with
 * `PLAYWRIGHT_BROWSERS_PATH` pointed at an empty directory, it still returns a fully-formed path for
 * the revision this installed `playwright-core` version expects (e.g.
 * `.../chromium-1243/chrome-linux64/chrome`), and that file does not exist on disk. It computes the
 * path from its own bundled revision metadata unconditionally, whether or not
 * `npx playwright-core install chromium` was ever run — so THIS function has to check `existsSync()`
 * on whatever comes back before trusting it, treating a merely-computed-but-absent path as "this rule
 * didn't match" exactly like the conventional paths below reporting `existsSync() === false` rather
 * than the caller crashing on a missing file. That check is what actually keeps the fall-through to a
 * system browser working — without it, this rule would "win" with a dead path on any host that has a
 * system Chrome but has never run the playwright-core install step, and the caller would try to launch
 * a file that isn't there instead of ever reaching the conventional paths below. A throw is a second,
 * narrower possibility (e.g. a `PLAYWRIGHT_BROWSERS_PATH` value it cannot even parse) — kept handled by
 * the `try`/`catch` below, but it is not the common "not installed" case. Either way — non-existent
 * computed path, or a throw — the remaining rules keep running.
 */
function resolvePlaywrightManagedExecutablePath(): string | null {
  try {
    const managedPath = chromium.executablePath();
    return existsSync(managedPath) ? managedPath : null;
  } catch {
    return null;
  }
}

/**
 * Bounds how many renders run at once: with no dedicated rate limit on this expensive operation, PDF
 * rendering shares ONE browser process for the whole instance, and every render holds a real
 * Chromium page (a renderer process plus its own memory) open for the duration of `page.pdf()`. With
 * no cap, a single authenticated account — well within the normal global request throttle — can
 * already push well over a hundred concurrent renders, and because the browser is shared, a spike
 * from one company degrades PDF rendering for every other company on the same instance (self-host or
 * SaaS). Rather than rejecting a caller outright once the cap is hit, `acquireRenderSlot` queues
 * them: a burst is throttled to this many renders in flight, not failed.
 *
 * Configurable via `PDF_RENDER_CONCURRENCY` for an operator who genuinely has the memory (and the
 * volume) to raise it, or who wants it lower on a constrained box. Garbage or non-positive input
 * (an empty/unset var included) falls back to the default rather than producing `NaN` or `0` — a
 * `NaN` limit would make the `<` comparison below always false, so every render would queue forever
 * and none would ever run: a misconfiguration must degrade to "the default limit", never to a silent
 * full deadlock of PDF rendering.
 */
export const MAX_CONCURRENT_RENDERS = readIntEnv('PDF_RENDER_CONCURRENCY', 4);

/** How many renders currently hold a slot (i.e. hold a page until their PDF is written). */
let activeRenders = 0;
/** FIFO of renders waiting for a slot — resolved one at a time as slots free up, in arrival order. */
const renderQueue: Array<() => void> = [];

/**
 * Reserves one of the `MAX_CONCURRENT_RENDERS` slots, waiting in FIFO order if none is free right
 * now. Always paired with `releaseRenderSlot()` in the `finally` of `renderPdf` below, so a slot is
 * freed (and the next queued render admitted) even when the render itself throws.
 */
function acquireRenderSlot(): Promise<void> {
  if (activeRenders < MAX_CONCURRENT_RENDERS) {
    activeRenders++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    renderQueue.push(() => {
      activeRenders++;
      resolve();
    });
  });
}

function releaseRenderSlot(): void {
  activeRenders--;
  const next = renderQueue.shift();
  if (next) next();
}

/**
 * Initializes the shared browser instance. Throws with a clear message if launch fails.
 */
async function getBrowser(): Promise<Browser> {
  if (browserInstance?.isConnected()) {
    return browserInstance;
  }

  // A launch is already under way (this is the second-or-later concurrent caller) — wait for THAT
  // one instead of starting a second browser. See `launchPromise`'s own header above.
  if (launchPromise) {
    return launchPromise;
  }

  launchPromise = launchBrowser();
  try {
    browserInstance = await launchPromise;
    return browserInstance;
  } finally {
    // Whether launchBrowser() resolved or rejected, this launch is no longer "in flight" — the next
    // call (a retry after a failure, or the next disconnect) must be able to start a fresh one.
    launchPromise = null;
  }
}

/**
 * Whether Chromium runs with its own sandbox, read from `CHROMIUM_SANDBOX`:
 *  - `on`: the sandbox is required; a launch that cannot set it up fails.
 *  - `off`: always `--no-sandbox` (the only behaviour before this setting existed).
 *  - `auto` (default, also any unknown value): sandboxed whenever the process is not root, with a
 *    logged fallback to `--no-sandbox` if the host refuses the namespaces Chromium needs (a default
 *    Docker seccomp profile, a kernel that forbids unprivileged user namespaces). Root always gets
 *    `--no-sandbox`: Chromium refuses to start sandboxed as root.
 *
 * The sandbox matters here because the page rendered can carry user-submitted data and is reachable
 * through public share links: without it, a renderer exploit runs with the backend's own rights.
 */
export type ChromiumSandboxMode = 'on' | 'off' | 'auto';

export function resolveChromiumSandboxMode(env: NodeJS.ProcessEnv = process.env): ChromiumSandboxMode {
  const raw = (env.CHROMIUM_SANDBOX ?? '').trim().toLowerCase();
  if (['on', 'true', '1', 'required'].includes(raw)) return 'on';
  if (['off', 'false', '0'].includes(raw)) return 'off';
  return 'auto';
}

function isRoot(): boolean {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

/**
 * `handleSIGTERM`/`handleSIGINT`/`handleSIGHUP` are turned off on purpose. Left at Playwright's
 * defaults (all `true`), `launch()` installs its own `process.on('SIGTERM', ...)` listener that only
 * closes the browsers and never exits. Nest's `enableShutdownHooks()` closes the app, removes its own
 * listener and re-sends the signal to the process (`process.kill(pid, signal)`), expecting Node's
 * default action to end it. Playwright's listener swallows that second signal, so the process stays
 * up until it is SIGKILLed. The browser is closed by `closePdfRenderer()` instead, from a Nest
 * shutdown hook (`PdfRendererWarmupService.onApplicationShutdown`).
 */
/**
 * `--disable-dev-shm-usage` makes Chromium put its shared memory in /tmp instead of /dev/shm.
 * Docker gives a container 64 MB of /dev/shm, and Kubernetes the same unless a memory volume is
 * mounted there; a few concurrent renders exhaust it and the renderer dies with "Target crashed".
 */
export function chromiumLaunchArgs(sandbox: boolean): string[] {
  return sandbox ? ['--disable-dev-shm-usage'] : ['--no-sandbox', '--disable-dev-shm-usage'];
}

async function launchChromium(executablePath: string, sandbox: boolean): Promise<Browser> {
  return chromium.launch({
    executablePath,
    headless: true,
    chromiumSandbox: sandbox,
    args: chromiumLaunchArgs(sandbox),
    handleSIGTERM: false,
    handleSIGINT: false,
    handleSIGHUP: false,
  });
}

async function launchBrowser(): Promise<Browser> {
  // Resolved BEFORE the try/catch below on purpose: "no Chromium found" is a distinct, actionable
  // configuration error, not a launch failure — it must reach the caller with its own named message
  // intact, not get re-wrapped into the generic "could not be launched" text below.
  const executablePath = resolveChromiumExecutablePath();
  const mode = resolveChromiumSandboxMode();
  const sandbox = mode === 'on' || (mode === 'auto' && !isRoot());

  try {
    let browser: Browser;
    try {
      browser = await launchChromium(executablePath, sandbox);
    } catch (error) {
      if (!(sandbox && mode === 'auto')) throw error;
      logger.warn('PDF renderer: Chromium sandbox unavailable, falling back to --no-sandbox', {
        category: 'documents',
        details: {
          message: error instanceof Error ? error.message : String(error),
          hint: 'Set CHROMIUM_SANDBOX=off to silence this, or allow user namespaces (see the deployment docs) and set CHROMIUM_SANDBOX=on to require the sandbox.',
        },
      });
      browser = await launchChromium(executablePath, false);
    }
    logger.debug('PDF renderer browser launched', {
      category: 'documents',
      details: { executablePath, sandboxMode: mode },
    });
    return browser;
  } catch (error) {
    logger.error('PDF renderer browser launch failed', {
      category: 'documents',
      details: { message: error instanceof Error ? error.message : String(error) },
    });
    throw new Error(
      `PDF renderer unavailable: Chrome/Chromium could not be launched. ${error instanceof Error ? error.message : 'Unknown error'}`,
    );
  }
}

/**
 * Launches the shared browser NOW, instead of letting the first render pay for it.
 *
 * `getBrowser()` above is lazy on purpose — nothing in this module starts a Chromium until something
 * actually asks for a PDF — but that laziness has a price, and it is always charged to whoever
 * happens to be first after a boot: a real user downloading their own invoice, or the first queued
 * send of a deploy. Measured on a shared CI runner, the same render costs ~0.5-0.9 s with the browser
 * already up, and anywhere from 1.5 s to over 30 s with the launch folded in — the cold-disk cost of
 * faulting a ~170 MB Chromium snapshot in for the first time. A deployment can absorb that wait; a
 * customer waiting on an invoice should not have to, so a process that is going to render calls this
 * at boot and moves the cost to where nobody is watching a spinner.
 *
 * Opens no page and renders nothing, deliberately: the LAUNCH is the whole cost (a
 * `newPage()`/`page.pdf()` pair on a browser that is already up is milliseconds — the same spread
 * above shows it), so a throwaway render would buy nothing and would hold one of the
 * `MAX_CONCURRENT_RENDERS` slots while it did.
 *
 * Rejects exactly the way `getBrowser()` does when no Chromium can be resolved or launched — this
 * function deliberately decides nothing about what that means, because the answer differs by caller.
 * `PdfRendererWarmupService` (pdf-renderer-warmup.service.ts, the only production caller) logs it and
 * lets the process boot anyway; see its own header for why that has to stay true.
 */
export async function warmUpPdfRenderer(): Promise<void> {
  await getBrowser();
}

/**
 * Closes the shared browser, if one is up or being launched, so the process can exit on its own.
 * Called from a Nest shutdown hook; never rejects, because a browser that fails to close must not
 * stop the rest of the shutdown. Safe to call when no browser was ever launched.
 */
export async function closePdfRenderer(): Promise<void> {
  let browser = browserInstance;
  if (!browser && launchPromise) {
    browser = await launchPromise.catch(() => null);
  }
  browserInstance = null;
  idlePages = [];
  idlePagesBrowser = null;
  if (!browser) return;
  try {
    await browser.close();
  } catch (error) {
    logger.warn('PDF renderer browser did not close cleanly on shutdown', {
      category: 'documents',
      details: { message: error instanceof Error ? error.message : String(error) },
    });
  }
}

export interface RenderPdfOptions {
  /**
   * Plain text (never HTML) to repeat in a small footer on EVERY printed page — the mechanism this
   * product uses to satisfy Portugal's "o ATCUD deve constar em todas as páginas" (Portaria n.º
   * 195/2020, art. 4.º n.º 3, quoted in countries/data/pt.json (section "policy")) requirement. `render-html.ts`'s
   * own CSS declares no `@page` rule, and its break rules only keep blocks together: a repeating
   * footer is not something the MAIN document HTML can produce on its own, however it paginates. Chromium
   * itself CAN, natively, via `page.pdf()`'s own `displayHeaderFooter`/`footerTemplate`: those render a
   * SEPARATE, tiny HTML fragment Chromium repeats in the margin area of every page it lays out, driven
   * by print pagination rather than anything in the main document's own flow — exactly the "every
   * page" guarantee the main content cannot give by itself. Absent (the default) renders no footer at
   * all and leaves every `page.pdf()` option below EXACTLY as before this feature existed — the proof
   * that a non-Portuguese (or non-invoice) document's PDF is byte-for-byte unchanged.
   */
  footerText?: string;
}

/**
 * Renders HTML to a PDF buffer. With `PDF_RENDERER_URL` set, the render is sent to the dedicated
 * renderer process (`ROLE=pdf`) and this process never starts a browser; otherwise it runs here, on
 * the shared headless Chromium above. Throws if the PDF engine fails.
 */
export async function renderPdf(html: string, options: RenderPdfOptions = {}): Promise<Buffer> {
  const remote = resolvePdfRendererClientConfig();
  if (remote) return renderPdfRemotely(remote, html, options);
  return renderPdfLocally(html, options);
}

/** Renders on this process's own shared Chromium, whatever `PDF_RENDERER_URL` says. */
export async function renderPdfLocally(html: string, options: RenderPdfOptions = {}): Promise<Buffer> {
  await acquireRenderSlot();

  let browser: Browser | null = null;
  let pooled: PooledPage | null = null;
  let succeeded = false;

  try {
    browser = await getBrowser();
    pooled = await takePage(browser);
    const { page } = pooled;

    // Every document this renderer receives is fully self-contained HTML: `render-html.ts` inlines
    // all CSS directly, and the one embedded image (the SEPA payment QR, `sepa-qr.ts`) arrives as a
    // base64 `data:image/png;...` URI, not a URL. There is no external network fetch this page could
    // ever wait on, so `networkidle` would only add latency waiting for network activity that never
    // starts — `domcontentloaded` (the DOM finished parsing) is already the point at which everything
    // this page will ever render is present.
    await page.setContent(html, { waitUntil: 'domcontentloaded' });

    const { footerText } = options;

    // Generate PDF
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      // Puppeteer's `page.pdf()` applied a ~1cm margin on every side by default; Playwright's own
      // default is ZERO on every side. `render-html.ts`'s CSS declares no `@page` rule and no print
      // margin of its own, so this explicit block is the ONLY thing producing the printable gutter —
      // omitting it (e.g. to "simplify" what looks like a redundant default) would silently reflow
      // every invoice, quote, receipt and credit note this product generates to the paper's edge.
      // The bottom margin grows slightly ONLY when a footer is requested, to leave the footer text
      // room without overlapping the last line of body content — every OTHER document keeps exactly
      // '1cm', unchanged.
      margin: { top: '1cm', right: '1cm', bottom: footerText ? '1.4cm' : '1cm', left: '1cm' },
      ...(footerText
        ? {
            displayHeaderFooter: true,
            // A non-empty, valid template is required even when only a FOOTER is wanted — an empty
            // string here would make Chromium fall back to its own default header (date/title/url),
            // never simply "no header at all". This is the standard way to suppress it.
            headerTemplate: '<span></span>',
            footerTemplate:
              `<div style="width:100%; font-size:8px; text-align:center; color:#333; ` +
              `padding:0 1cm;">${escapeHtml(footerText)}</div>`,
          }
        : {}),
    });

    pooled.renders++;
    succeeded = true;
    return Buffer.from(pdfBuffer);
  } catch (error) {
    logger.error('PDF rendering failed', {
      category: 'documents',
      details: { message: error instanceof Error ? error.message : String(error) },
    });
    if (error instanceof Error && error.message.includes('PDF renderer unavailable')) {
      throw error;
    }
    throw new Error(`PDF rendering failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  } finally {
    await settlePage(browser, pooled, succeeded);
    releaseRenderSlot();
  }
}

/**
 * Hands a page back to the pool after a successful render, or closes it. A page that failed
 * mid-render is never handed to another document; the browser stays shared.
 */
async function settlePage(
  browser: Browser | null,
  pooled: PooledPage | null,
  succeeded: boolean,
): Promise<void> {
  if (!pooled) return;
  if (succeeded && browser !== null && tryReturnToPool(browser, pooled)) return;
  try {
    await pooled.page.close();
  } catch (closeError) {
    logger.debug('Page close error (non-fatal)', {
      category: 'documents',
      details: { message: closeError instanceof Error ? closeError.message : String(closeError) },
    });
  }
}
