// Loads every settings tab of a running production image in a real Chrome and fails on any
// Content-Security-Policy violation, listening from before the first script of each document.
const puppeteer = require('puppeteer-core')
const login = require('../lighthouse/login.cjs')

const origin = process.env.LH_APP_URL
const MARKER = 'CSP-VIOLATION'
const VARIANTS = ['desktop', 'phone'].flatMap((device) => ['light', 'dark'].map((theme) => ({ device, theme })))
// The API allows 120 requests a minute per route and per address, and one load asks for some routes
// several times. Spacing the loads keeps the audit under that limit without raising it.
const MIN_LOAD_INTERVAL_MS = 3000
let lastLoad = 0
const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true },
}

// What a failed load prints about its page, on top of what is logged as it happens.
const diagnostics = new WeakMap()
// One line per JavaScript file of a tab: who served it, and when it ended or was cancelled.
const scripts = new WeakMap()
// Documents a tab asked for: more than one in a single load means the app reloaded itself.
const documents = new WeakMap()

function watchScripts(page) {
  const seen = new Map()
  scripts.set(page, seen)
  documents.set(page, 0)
  const at = () => `+${Date.now() - lastLoad}ms`
  const served = (request) => {
    const response = request.response()
    if (!response) return 'no response'
    return response.fromServiceWorker() ? 'service worker' : 'not the service worker'
  }
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documents.set(page, documents.get(page) + 1)
    }
    if (request.resourceType() === 'script') {
      seen.set(request, `script ${request.url()} asked ${at()} (document ${documents.get(page)})`)
    }
  })
  const end = (request, outcome) => {
    if (seen.has(request)) seen.set(request, `${seen.get(request)}, ${outcome} ${at()}, ${served(request)}`)
  }
  page.on('requestfinished', (request) => end(request, 'finished'))
  page.on('requestfailed', (request) => end(request, `failed ${request.failure()?.errorText}`))
  page.on('load', () => seen.set(`load ${at()}`, `load event of document ${documents.get(page)} ${at()}`))
}

async function openPage(browser, { device, theme }, found) {
  const page = await browser.newPage()
  const noted = []
  diagnostics.set(page, noted)
  watchScripts(page)
  await page.setViewport(VIEWPORTS[device])
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }])
  await page.evaluateOnNewDocument(
    (marker, value) => {
      localStorage.setItem('vite-ui-theme', value)
      document.addEventListener('securitypolicyviolation', (e) =>
        console.error(marker, e.violatedDirective, e.blockedURI, `${e.sourceFile}:${e.lineNumber}`, e.sample),
      )
    },
    MARKER,
    theme,
  )
  page.on('pageerror', (error) => console.log(`  page error: ${error.message}`))
  page.on('console', (message) => {
    // A data: URL runs to tens of thousands of characters.
    const text = message.text().slice(0, 300)
    if (message.type() === 'error') console.log(`  console: ${text}`)
    if (/^warn/.test(message.type())) noted.push(`console warning: ${text}`)
    // An Error argument reads "JSHandle@error" in text(): its stack has to be asked from the page.
    if (message.type() === 'error' && message.args().length) {
      const parts = message.args().map((arg) => arg.evaluate((value) => String(value?.stack ?? value)))
      noted.push(
        Promise.all(parts).then(
          (values) => `console error: ${values.join(' ').slice(0, 2000)}`,
          () => `console error (arguments unreadable): ${text}`,
        ),
      )
    }
    if (text.includes(MARKER) || /Content Security Policy/i.test(text)) found.push(text)
  })
  page.on('requestfailed', (request) =>
    noted.push(`request failed: ${request.url().slice(0, 300)} ${request.failure()?.errorText}`),
  )
  // A throttled page renders no tab content, so its silence would prove nothing.
  page.on('response', (response) => {
    if (response.status() >= 400) console.log(`  HTTP ${response.status()} ${response.url()}`)
    if (response.status() === 429) found.push(`429 ${response.url()}`)
  })
  return page
}

async function printDiagnostics(page) {
  // textContent, not innerText: the error screen keeps its message in a folded <details>.
  const details = await page
    .$$eval('details', (blocks) =>
      blocks.map((block) => [...block.children].map((child) => child.textContent).join(': ')),
    )
    .catch((error) => [`unreadable: ${error.message}`])
  for (const text of details) console.log(`  details block: ${text.slice(0, 2000)}`)
  for (const text of await Promise.all(diagnostics.get(page))) console.log(`  ${text}`)
  const worker = await page
    .evaluate(() => Boolean(navigator.serviceWorker?.controller))
    .catch((error) => `unknown: ${error.message}`)
  console.log(`  page controlled by a service worker: ${worker}`)
  for (const line of scripts.get(page).values()) console.log(`  ${line}`)
}

// A reload that recovers would hide the failed load: it is reported even when the page ends up fine.
async function reportReload(page, path) {
  if (documents.get(page) < 2) return
  console.log(`::warning::automatic reload while loading ${path} (${documents.get(page)} documents)`)
  await printDiagnostics(page)
}

async function load(page, path, theme) {
  await new Promise((resolve) => setTimeout(resolve, lastLoad + MIN_LOAD_INTERVAL_MS - Date.now()))
  lastLoad = Date.now()
  try {
    await render(page, path, theme)
  } catch (error) {
    console.log(`${path} (${theme}) failed to load`)
    await printDiagnostics(page)
    throw error
  }
  await reportReload(page, path)
}

async function render(page, path, theme) {
  await page.goto(`${origin}${path}`, { waitUntil: 'load' })
  await page.waitForSelector('main', { timeout: 30000 }).catch(async (error) => {
    const seen = await page.evaluate(() => `${location.pathname}: ${document.body.innerText.slice(0, 400)}`)
    throw new Error(`${path} rendered no <main> (${error.message}). Page at ${seen}`)
  })
  // The log stream keeps one request open for good, so an idle network is not guaranteed.
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 10000 }).catch(() => {})
  const state = await page.evaluate(() => ({
    path: location.pathname,
    dark: document.documentElement.classList.contains('dark'),
  }))
  if (state.path !== path) throw new Error(`${path} ended on ${state.path}`)
  if (state.dark !== (theme === 'dark')) throw new Error(`${path} is not in the ${theme} theme`)
}

async function settingsPaths(browser) {
  const found = []
  const page = await openPage(browser, VARIANTS[0], found)
  await load(page, '/settings/company', VARIANTS[0].theme)
  const hrefs = await page.$$eval('a[href^="/settings/"]', (links) => links.map((a) => a.getAttribute('href')))
  await page.close()
  const paths = [...new Set(hrefs)]
  if (paths.length < 4) throw new Error(`only ${paths.length} settings tabs found`)
  return paths
}

// Proves the listener sees a refusal: without this, a broken detector reads as a clean page.
async function controlRefusal(page, found) {
  const before = found.length
  await page.evaluate(() => {
    const script = document.createElement('script')
    script.textContent = 'window.cspControlRan = true'
    document.body.append(script)
  })
  await new Promise((resolve) => setTimeout(resolve, 500))
  const ran = await page.evaluate(() => window.cspControlRan === true)
  const caught = found.splice(before)
  if (ran || !caught.some((text) => text.includes(MARKER) && text.includes('inline'))) {
    throw new Error(`control inline script not refused and reported (ran: ${ran}, reports: ${caught.length})`)
  }
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] })
  let failures = 0
  try {
    await login(browser, { url: origin })
    const paths = await settingsPaths(browser)
    for (const variant of VARIANTS) {
      // One tab per load: in a reused tab the seventh full load timed out, most likely because earlier
      // documents still held the six connections an HTTP/1.1 origin allows.
      for (const [index, path] of paths.entries()) {
        const found = []
        const page = await openPage(browser, variant, found)
        await load(page, path, variant.theme)
        console.log(`${variant.device} ${variant.theme} ${path}: ${found.length ? 'FAIL' : 'ok'}`)
        for (const text of found) console.log(`  ${text}`)
        if (found.length) await printDiagnostics(page)
        failures += found.length
        if (index === paths.length - 1) await controlRefusal(page, found)
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
  if (failures) throw new Error(`${failures} CSP violation report(s) on the settings pages`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
