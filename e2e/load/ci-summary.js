#!/usr/bin/env node
// Markdown table of a k6 `--summary-export` file: p95 and p99 of every named request of
// scenario.js against its target (targets.js). Used by load-profile.yml for the job summary.
//
//   node ci-summary.js <summary.json>
import { readFileSync } from 'node:fs';

import { STEPS, targetFor, verdict } from './targets.js';

const file = process.argv[2];
if (!file) throw new Error('usage: ci-summary.js <summary.json>');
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
