// Temporary proof for #1498 against the production image: full loads in one tab, then what Back restores.
const { execSync } = require('node:child_process')
const puppeteer = require('puppeteer-core')
const login = require('../lighthouse/login.cjs')

const origin = process.env.LH_APP_URL
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const failures = []

// nginx's connections to the API: one per open event stream.
const upstream = () =>
  Number(
    execSync(
      `docker exec app sh -c 'cat /proc/net/tcp /proc/net/tcp6' | awk '$4=="01" && $3 ~ /:0BB8$/' | wc -l`,
    )
      .toString()
      .trim(),
  )

async function load(page, path) {
  const started = Date.now()
  await page.goto(`${origin}${path}`, { waitUntil: 'load', timeout: 90_000 })
  await page.waitForSelector('main', { timeout: 90_000 })
  const ms = Date.now() - started
  await sleep(2000)
  return ms
}

async function api(page, path, body) {
  const result = await page.evaluate(
    async (url, payload) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return { status: res.status, text: await res.text() }
    },
    path,
    body,
  )
  if (result.status >= 300) throw new Error(`POST ${path}: ${result.status} ${result.text.slice(0, 300)}`)
  return JSON.parse(result.text || '{}')
}

const seen = (page) =>
  page.evaluate(() => {
    const values = [...document.querySelectorAll('input')].map((input) => input.value)
    const text = `${document.body.innerText} ${values.join(' ')}`
    return {
      path: location.pathname,
      restored: sessionStorage.getItem('restored'),
      main: Boolean(document.querySelector('main')),
      acme: text.includes('Acme Corp'),
      beta: text.includes('Beta Corp'),
    }
  })

async function back(page, label) {
  const requests = []
  const note = (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/')) requests.push(pathname)
  }
  page.on('request', note)
  await page.evaluate(() => {
    sessionStorage.removeItem('restored')
    history.back()
  })
  for (const wait of [1000, 7000]) {
    await sleep(wait)
    console.log(`  ${label}, after ${wait === 1000 ? 1 : 8}s: ${JSON.stringify(await seen(page))} upstream=${upstream()}`)
  }
  page.off('request', note)
  console.log(`  ${label}, API requests: ${requests.join(' ') || 'none'}`)
}

async function openTab(browser) {
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(() => {
    window.addEventListener('pageshow', (e) => sessionStorage.setItem('restored', String(e.persisted)))
  })
  return page
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] })
  console.log(`Chrome ${await browser.version()}`)
  await login(browser, { url: origin })
  const page = await openTab(browser)

  console.log('\n=== eight full loads, then Back')
  await load(page, '/settings/company')
  const hrefs = await page.$$eval('a[href^="/settings/"]', (links) => links.map((a) => a.getAttribute('href')))
  const paths = [...new Set(hrefs)].filter((path) => path !== '/settings/logs').slice(0, 8)
  for (const [index, path] of paths.entries()) {
    const ms = await load(page, path)
    const streams = upstream()
    console.log(`  load ${index + 1} ${path}: ${ms} ms upstream=${streams}`)
    if (streams !== 1) failures.push(`${streams} streams after load ${index + 1}`)
    if (ms > 10_000) failures.push(`load ${index + 1} took ${ms} ms`)
  }
  await page.evaluate(() => {
    window.cachedDocument = true
  })
  const last = await page.evaluate(() => location.pathname)
  await load(page, '/settings/email')
  await back(page, 'Back')
  if (!(await page.evaluate(() => window.cachedDocument === true))) failures.push('unchanged company: reloaded')
  if ((await page.evaluate(() => location.pathname)) !== last) failures.push('Back ended on another page')
  if ((await seen(page)).restored !== 'true') failures.push('Back was not a cache restore')
  if (upstream() !== 1) failures.push(`${upstream()} streams after Back`)

  console.log('\n=== Back after a company switch')
  await load(page, '/settings/company')
  const first = await page.evaluate(async () => (await fetch('/api/company/info')).json())
  const beta = await api(page, '/api/companies', {
    name: 'Beta Corp',
    description: 'A second fictional company',
    phone: '+33123456780',
    email: 'contact@beta.org',
    address: '456 Main St',
    city: 'Paris',
    postalCode: '75001',
    country: 'France',
    countryCode: 'FR',
    currency: 'EUR',
    identifiers: [
      { scheme: 'LEGAL_ID', value: '73282932000074' },
      { scheme: 'VAT', value: 'FR44732829320' },
    ],
  })
  const betaId = beta.id ?? beta.company?.id
  if (!betaId || !first.id) throw new Error(`no company id: ${Object.keys(beta)} / ${Object.keys(first)}`)
  await api(page, '/api/companies/switch', { companyId: first.id })
  await load(page, '/settings/company')
  console.log(`  before the switch: ${JSON.stringify(await seen(page))}`)
  await api(page, '/api/companies/switch', { companyId: betaId })
  await page.evaluate(() => {
    window.cachedDocument = true
  })
  // The page that switches is the one Back will restore, as with the app's own switch to a destination.
  await load(page, '/dashboard')
  await back(page, 'Back')
  const after = await seen(page)
  if (await page.evaluate(() => window.cachedDocument === true)) failures.push('changed company: not reloaded')
  if (!after.beta || after.acme) failures.push(`changed company: shows ${JSON.stringify(after)}`)
  if (upstream() !== 1) failures.push(`${upstream()} streams after the switch`)

  await browser.close()
  if (failures.length) throw new Error(failures.join('; '))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
