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
    if (/^([a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(link)) continue;
    relativeLinks++;
    if (!exists(new URL(link, origin + page).pathname)) broken.push(`${page}: ${link}`);
  }
}

redirects.sort();
console.log(`[check-build-links] ${redirects.length} redirects, ${relativeLinks} relative links`);
console.log(redirects.join('\n'));
for (const dir of ['compliance', 'fr/compliance']) {
  const codes = new Set(fs.readdirSync(path.join(build, dir)));
  const letters = [...'abcdefghijklmnopqrstuvwxyz'];
  const unused = letters.flatMap((a) => letters.map((b) => a + b)).find((code) => !codes.has(code));
  console.log(`[check-build-links] /${dir}/${unused}/ is not built (404)`);
}
if (!redirects.length) broken.push('no redirect was generated');
if (broken.length) {
  console.error(`[check-build-links] broken:\n${broken.join('\n')}`);
  process.exit(1);
}
