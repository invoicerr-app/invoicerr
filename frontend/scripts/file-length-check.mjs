#!/usr/bin/env node
/**
 * Frontend file-length guard: no frontend source file may be longer than MAX_LINES lines.
 *
 * Files that were already longer when the rule was introduced are listed in
 * `file-length-baseline.json` with their line count at that time. They may shrink but never grow,
 * and a file that falls to MAX_LINES or fewer must be removed from the baseline (the check says so),
 * so the list only ever gets shorter. Every other file must stay within MAX_LINES.
 *
 * Scope: frontend/src, *.ts / *.tsx / *.js / *.css, without tests (*.spec.*, *.test.*), the
 * translation catalogs (src/locales) and type declarations (*.d.ts). Data files such as
 * src/lib/constants/currencies.tsx are NOT excluded: they sit in the baseline, so they cannot grow
 * but are not exempt from a future split.
 *
 * Usage: node frontend/scripts/file-length-check.mjs            check (exit 1 on a violation)
 *        node frontend/scripts/file-length-check.mjs --update   rewrite the baseline (shrink only)
 * Only Node's own fs/path/url: no install step needed.
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_LINES = 300;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = join(root, "scripts", "file-length-baseline.json");
const update = process.argv.includes("--update");

const isSource = (p) =>
  /\.(ts|tsx|js|css)$/.test(p) && !p.endsWith(".d.ts") && !/\.(spec|test)\.[^/]+$/.test(p);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(root, full).replaceAll("\\", "/");
    if (rel === "src/locales") continue;
    if (statSync(full).isDirectory()) walk(full, out);
    else if (isSource(rel)) out.push(rel);
  }
  return out;
}

const countLines = (rel) => {
  const text = readFileSync(join(root, rel), "utf8");
  if (text === "") return 0;
  return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
};

// Plain code-unit order, identical to the default sort, so the baseline order does not change.
const byCodeUnit = (a, b) => Number(a > b) - Number(a < b);

const current = {};
for (const rel of walk(join(root, "src")).sort(byCodeUnit)) current[rel] = countLines(rel);

const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));

if (update) {
  const next = {};
  for (const [rel, n] of Object.entries(current)) {
    if (n > MAX_LINES && baseline[rel] !== undefined) next[rel] = Math.min(n, baseline[rel]);
  }
  writeFileSync(baselinePath, JSON.stringify(next, null, 2) + "\n");
  console.log(`Baseline rewritten: ${Object.keys(next).length} files.`);
  process.exit(0);
}

const errors = [];
for (const [rel, n] of Object.entries(current)) {
  if (n <= MAX_LINES) continue;
  const allowed = baseline[rel];
  if (allowed === undefined) errors.push(`${rel}: ${n} lines, over the ${MAX_LINES}-line limit (new or newly oversized file). Split it.`);
  else if (n > allowed) errors.push(`${rel}: ${n} lines, it was ${allowed} when the rule was introduced and may not grow. Move code out instead.`);
}
for (const [rel, allowed] of Object.entries(baseline)) {
  if (current[rel] === undefined) errors.push(`${rel}: listed in file-length-baseline.json but gone. Remove it from the list.`);
  else if (current[rel] <= MAX_LINES) errors.push(`${rel}: now ${current[rel]} lines, within the limit. Remove it from file-length-baseline.json (run with --update).`);
  else if (current[rel] < allowed) errors.push(`${rel}: shrank from ${allowed} to ${current[rel]}. Lower the baseline (run with --update) so it cannot grow back.`);
}

if (errors.length) {
  console.error(`File-length check failed (limit ${MAX_LINES} lines):\n` + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}
console.log(`File-length check OK: ${Object.keys(baseline).length} oversized files held at or below their baseline, none new.`);
