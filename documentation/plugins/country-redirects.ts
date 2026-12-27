import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..');
const countryPages = path.join(root, 'docs/developer-guide/countries');

/**
 * Old `/compliance/<iso2>/` URLs of a country page. The code is read from the data file the page
 * cites. A code with a compliance page keeps serving it, so only its `/fr/` URL is redirected.
 */
export default function countryRedirects(existingPath: string): string[] | undefined {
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

  return [`/fr/compliance/${code}/`, ...(hasCompliancePage ? [] : [`/compliance/${code}/`])];
}
