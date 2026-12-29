// Diagnostic for #1498: full loads of distinct settings pages in ONE tab of a real Chrome against the
// production image (plain HTTP/1.1), recording load times, open sockets and back/forward cache use.
const { execSync } = require('node:child_process')
const fs = require('node:fs')
const puppeteer = require('puppeteer-core')
const login = require('../lighthouse/login.cjs')

const origin = process.env.LH_APP_URL
const LOADS = 12
const TIMEOUT_MS = 90_000
const STALL_MS = 10_000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const MODES = [
  { name: 'reused-tab', gap: 3000 },
  { name: 'reused-tab-no-service-worker', gap: 3000, bypassWorker: true },
  { name: 'reused-tab-bfcache-off', gap: 3000, args: ['--disable-features=BackForwardCache'] },
  { name: 'reused-tab-no-eventsource', gap: 3000, inject: 'stub' },
  { name: 'reused-tab-close-on-pagehide', gap: 3000, inject: 'close' },
  { name: 'reused-tab-25s-between-loads', gap: 25_000 },
  { name: 'reused-tab-reload', gap: 3000, reload: true },
  { name: 'new-tab-per-load', gap: 3000, newTab: true },
  { name: 'reused-tab-same-url', gap: 3000, sameUrl: true },
]

function inject(kind) {
  if (kind === 'stub') {
    window.EventSource = class {
      close() {}
    }
    return
  }
  const Native = window.EventSource
  const open = []
  window.EventSource = class extends Native {
    constructor(...args) {
      super(...args)
      open.push(this)
    }
  }
  window.addEventListener('pagehide', () => {
    for (const source of open) source.close()
  })
}

const count = (command) => Number(execSync(command).toString().trim())
// Chrome's own sockets to the app, and nginx's upstream connections to the API inside the container.
const browserSockets = () => count("ss -Htn state established '( dport = :8080 )' | wc -l")
const upstreamSockets = () =>
  count(
    `docker exec app sh -c 'cat /proc/net/tcp /proc/net/tcp6' | awk '$4=="01" && $3 ~ /:0BB8$/' | wc -l`,
  )

// Counts the requests Chrome parked because the origin already had six sockets in use.
function netLogStalls(file) {
  const raw = fs.readFileSync(file, 'utf8')
  const id = raw.match(/"SOCKET_POOL_STALLED_MAX_SOCKETS_PER_GROUP":(\d+)/)?.[1]
  if (!id) return 'unreadable'
  return raw.split('\n').filter((line) => new RegExp(`"type":${id}[,}]`).test(line)).length
}

async function openTab(browser, mode) {
  const page = await browser.newPage()
  if (mode.inject) await page.evaluateOnNewDocument(inject, mode.inject)
  // sessionStorage, not the console: a message logged while a document unloads is not delivered.
  await page.evaluateOnNewDocument(() => {
    window.addEventListener('pagehide', (e) => sessionStorage.setItem('pagehide', String(e.persisted)))
  })
  const cdp = await page.createCDPSession()
  await cdp.send('Network.enable')
  if (mode.bypassWorker) await cdp.send('Network.setBypassServiceWorker', { bypass: true })
  return page
}

async function run(mode, cookies, paths) {
  const netLog = `/tmp/netlog-${mode.name}.json`
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH,
    args: ['--no-sandbox', `--log-net-log=${netLog}`, ...(mode.args ?? [])],
  })
  console.log(`\n=== ${mode.name} (Chrome ${await browser.version()})`)
  console.log(
    `  cache flags: ${browser.process().spawnargs.filter((a) => /features|back-forward/i.test(a)).join(' ')}`,
  )
  await browser.setCookie(...cookies)
  const durations = []
  let page = await openTab(browser, mode)
  for (let i = 1; i <= LOADS; i += 1) {
    if (mode.newTab && i > 1) {
      await page.close()
      page = await openTab(browser, mode)
    }
    const path = mode.sameUrl || mode.reload ? paths[0] : paths[(i - 1) % paths.length]
    const started = Date.now()
    let outcome = 'ok'
    try {
      if (mode.reload && i > 1) await page.reload({ waitUntil: 'load', timeout: TIMEOUT_MS })
      else await page.goto(`${origin}${path}`, { waitUntil: 'load', timeout: TIMEOUT_MS })
      await page.waitForSelector('main', { timeout: TIMEOUT_MS })
    } catch (error) {
      outcome = error.message.split('\n')[0]
    }
    const ms = Date.now() - started
    durations.push(ms)
    await sleep(mode.gap)
    const left = await page
      .evaluate(() => `persisted=${sessionStorage.getItem('pagehide')} history=${history.length}`)
      .catch(() => 'unreadable')
    console.log(
      `  load ${i} ${path}: ${ms} ms ${outcome}; browser sockets=${browserSockets()} upstream=${upstreamSockets()}; ${left}`,
    )
  }
  await browser.close()
  const stalled = durations.map((ms, i) => (ms > STALL_MS ? i + 1 : null)).filter(Boolean)
  return { mode: mode.name, stalled: stalled.join(',') || 'none', maxMs: Math.max(...durations), netLogStalls: netLogStalls(netLog) }
}

async function main() {
  const first = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] })
  await login(first, { url: origin })
  const page = await first.newPage()
  await page.goto(`${origin}/settings/company`, { waitUntil: 'load' })
  await page.waitForSelector('a[href^="/settings/"]')
  const hrefs = await page.$$eval('a[href^="/settings/"]', (links) => links.map((a) => a.getAttribute('href')))
  // The log page polls every second, a second stream that would blur the count.
  const paths = [...new Set(hrefs)].filter((path) => path !== '/settings/logs')
  console.log(`paths: ${paths.join(' ')}`)
  const cookies = await first.cookies()
  await first.close()

  const results = []
  for (const mode of MODES) {
    results.push(await run(mode, cookies, paths))
    // Lets the per-minute API throttle and the previous browser's sockets drain.
    await sleep(60_000)
  }
  console.log('\n=== summary')
  console.table(results)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
