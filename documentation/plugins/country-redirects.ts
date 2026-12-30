import fs from 'node:fs';
import path from 'node:path';
import movedUrls from './moved-urls.json';

const root = path.join(__dirname, '..');
const countryPages = path.join(root, 'docs/developer-guide/countries');

/**
 * Old `/compliance/<iso2>/` URLs of a country page. The code is read from the data file the page
 * cites. A code with a compliance page keeps serving it, so nothing is redirected from here.
 */
function countryRedirects(existingPath: string): string[] | undefined {
  const slug = /^\/docs\/developer-guide\/countries\/([^/]+)\/$/.exec(existingPath)?.[1];
  if (!slug) return undefined;

  const markdown = fs.readFileSync(path.join(countryPages, `${slug}.md`), 'utf-8');
  const codes = new Set(Array.from(markdown.matchAll(/countries\/data\/([a-z]{2})\.json/g), (m) => m[1]));
  if (codes.size === 0) return undefined;
  if (codes.size > 1) throw new Error(`${slug}.md cites several country data files: ${[...codes]}`);
  const [code] = codes;

  const hasCompliancePage = fs
    .readdirSync(path.join(root, 'compliance'))
    .some((file) => file.startsWith(`${code.toUpperCase()}-`));

  return hasCompliancePage ? undefined : [`/fr/compliance/${code}/`, `/compliance/${code}/`];
}

/** Every old URL of a page: moved pages, the retired French locale, old country pages. */
export default function createRedirects(existingPath: string): string[] {
  const moved: Record<string, string[]> = movedUrls;
  return [
    ...(moved[existingPath] ?? []),
    ...(existingPath.endsWith('.html') ? [] : [`/fr${existingPath}`]),
    ...(countryRedirects(existingPath) ?? []),
  ];
}
