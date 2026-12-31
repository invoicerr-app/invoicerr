// Runs after `docusaurus build`: every redirect and every relative link must reach a built file.
import fs from 'node:fs';
import path from 'node:path';

const build = path.join(import.meta.dirname, '..', 'build');
const origin = 'https://docs.invoicerr.app';
const exists = (pathname) => {
  const file = path.join(build, decodeURIComponent(pathname));
  return fs.existsSync(pathname.endsWith('/') ? path.join(file, 'index.html') : file);
};

const redirects = [];
const broken = [];
let links = 0;
let relativeLinks = 0;
for (const file of fs.readdirSync(build, {recursive: true})) {
  if (!file.endsWith('.html')) continue;
  const html = fs.readFileSync(path.join(build, file), 'utf-8');
  const page = `/${file.replace(/index\.html$/, '')}`;

  const target = /http-equiv="refresh" content="0; url=([^"]+)"/.exec(html)?.[1];
  if (target) {
    redirects.push(`${page} -> ${target}`);
    if (!exists(new URL(target, origin).pathname)) broken.push(`${page} -> ${target}`);
    continue;
  }

  // Changelog posts are GitHub release notes, not pages of this repository.
  if (page.startsWith('/changelog/')) continue;
  for (const [, , link] of html.matchAll(/<(?:a|img|script|link)\s[^>]*?(href|src)=["']?([^"'\s>]+)/g)) {
    links++;
    if (/^([a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(link)) continue;
    relativeLinks++;
    if (!exists(new URL(link, origin + page).pathname)) broken.push(`${page}: ${link}`);
  }
}

redirects.sort((a, b) => a.localeCompare(b));
console.log(`[check-build-links] ${redirects.length} redirects, ${relativeLinks} relative links out of ${links}`);
console.log(redirects.join('\n'));
for (const dir of ['compliance', 'fr/compliance']) {
  const codes = new Set(fs.readdirSync(path.join(build, dir)));
  const letters = [...'abcdefghijklmnopqrstuvwxyz'];
  const unused = letters.flatMap((a) => letters.map((b) => a + b)).find((code) => !codes.has(code));
  console.log(`[check-build-links] /${dir}/${unused}/ is not built (404)`);
}
const sitemap = fs.readFileSync(path.join(build, 'sitemap.xml'), 'utf-8');
const urls = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
for (const url of urls) {
  const {pathname} = new URL(url);
  if (!pathname.endsWith('/') || !exists(pathname)) broken.push(`sitemap: ${url}`);
}
console.log(`[check-build-links] ${urls.length} sitemap URLs, e.g. ${urls.slice(0, 3).join(' ')}`);

// A redirect is only generated while its target page exists, so a renamed page drops it silently.
const movedUrls = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../plugins/moved-urls.json')));
for (const [target, sources] of Object.entries(movedUrls)) {
  for (const source of sources) {
    if (!redirects.includes(`${source} -> ${target}`)) broken.push(`missing redirect: ${source} -> ${target}`);
  }
}
if (!redirects.includes('/fr/ -> /')) broken.push('missing redirect: /fr/ -> /');
for (const url of urls) {
  if (/\/(search|compliance-country)\/$/.test(url)) broken.push(`sitemap must not list ${url}`);
}

if (!redirects.length) broken.push('no redirect was generated');
if (broken.length) {
  console.error(`[check-build-links] broken:\n${broken.join('\n')}`);
  process.exit(1);
}
