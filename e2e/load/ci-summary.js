#!/usr/bin/env node
// Markdown table of a k6 `--summary-export` file: p95 and p99 of every named request of
// scenario.js against its target (targets.js). Used by load-profile.yml for the job summary.
//
//   node ci-summary.js <summary.json>
//
// The file must sit under the load working directory ($RUNNER_TEMP/load, or the system temp
// directory outside Actions): the path comes from the command line and is never trusted as is.
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { STEPS, targetFor, verdict } from './targets.js';

const arg = process.argv[2];
if (!arg) throw new Error('usage: ci-summary.js <summary.json>');
const root = path.resolve(process.env.RUNNER_TEMP ?? tmpdir(), 'load');
const file = path.resolve(root, arg);
if (!file.startsWith(root + path.sep) || path.extname(file) !== '.json') {
  throw new Error(`ci-summary.js: ${arg} is not a .json file under ${root}`);
}
const { metrics } = JSON.parse(readFileSync(file, 'utf8'));

const ms = (v) => (v === undefined ? 'n/a' : `${Math.round(v)}`);
const rows = STEPS.map((step) => {
  const m = metrics[`http_req_duration{name:${step}}`];
  const measured = m ? { p95: m['p(95)'], p99: m['p(99)'], count: m.count } : null;
  const target = targetFor(step);
  const result = verdict(step, measured);
  return `| \`${step}\` | ${ms(measured?.p95)} | ${ms(measured?.p99)} | ${target.p95} / ${target.p99} | ${result ?? 'no sample'} |`;
});

console.log(
  [
    '| Request | p95 (ms) | p99 (ms) | Target p95 / p99 (ms) | Result |',
    '|---|--:|--:|--:|---|',
    ...rows,
  ].join('\n'),
);
