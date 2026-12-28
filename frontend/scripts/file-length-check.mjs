#!/usr/bin/env node
/**
 * Frontend file-length guard: no frontend source file may be longer than MAX_LINES lines.
 *
 * A file already longer than that on the base branch may shrink but never grow (a rename keeps its
 * allowance). Every other file must stay within MAX_LINES. There is no stored list of exceptions: the
 * base branch is the reference, so the set of oversized files only ever gets shorter.
 *
 * Scope: frontend/src, *.ts / *.tsx / *.js / *.css, without tests (*.spec.*, *.test.*), the
 * translation catalogs (src/locales) and type declarations (*.d.ts). Data files such as
 * src/lib/constants/currencies.tsx are NOT excluded: they cannot grow but are not exempt from a
 * future split.
 *
 * Usage: node frontend/scripts/file-length-check.mjs         against HEAD^1, what CI uses
 *        node frontend/scripts/file-length-check.mjs --dev   against the point where the branch left origin/dev
 * Only Node's own modules and git: no install step needed.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_LINES = 300;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// An absolute path, so that PATH cannot substitute another program.
const GIT = "/usr/bin/git";

const git = (...args) => execFileSync(GIT, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const base = process.argv.includes("--dev") ? git("merge-base", "origin/dev", "HEAD").trim() : "HEAD^1";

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

const countLines = (text) => {
  if (text === "") return 0;
  return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
};

// Fails loudly on an unknown ref, rather than reporting every oversized file as new.
git("rev-parse", "--verify", `${base}^{commit}`);
const baseFiles = new Set(git("ls-tree", "-r", "-z", "--name-only", base, "--", "src").split("\0"));
const renamedFrom = new Map(
  git("diff", "-M", "--name-status", "--diff-filter=R", "--relative", base, "--", "src")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .map(([, from, to]) => [to, from]),
);

const errors = [];
let oversized = 0;
for (const rel of walk(join(root, "src"))) {
  const lines = countLines(readFileSync(join(root, rel), "utf8"));
  if (lines <= MAX_LINES) continue;
  oversized += 1;
  const origin = renamedFrom.get(rel) ?? rel;
  const before = baseFiles.has(origin) ? countLines(git("show", `${base}:./${origin}`)) : 0;
  if (before <= MAX_LINES) {
    errors.push(`${rel}: ${lines} lines, over the ${MAX_LINES}-line limit (new or newly oversized file). Split it.`);
  } else if (lines > before) {
    errors.push(`${rel}: ${lines} lines, it is ${before} on the base branch and may not grow. Move code out instead.`);
  }
}

if (errors.length) {
  console.error(`File-length check failed (limit ${MAX_LINES} lines):\n` + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}
console.log(`File-length check OK: ${oversized} oversized files, none grown and none new.`);
