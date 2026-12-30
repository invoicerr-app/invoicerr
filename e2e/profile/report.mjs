// Turns the profiler's dumps into methods.csv (every method) and summary.md (the rankings).
//
//   node report.mjs <output dir> <name>=<dir> [<name>=<dir> ...]
//
// Each <dir> holds inventory.json and the dumps of one run. The run named `head` is ranked; a run
// named `base` is what `head` is compared with.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PHASES = ['walk', 'load'];
const SLOWER_RATIO = 1.5;
const SLOWER_MS = 5;
const MIN_CALLS = 20;

export function percentile(samples, p) {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Sums the dumps of every process, per phase.
export function merge(dumps) {
  const phases = {};
  const instrumented = new Set();
  let overhead;
  for (const dump of dumps) {
    for (const { key } of dump.instrumented) instrumented.add(key);
    overhead ??= dump.overhead;
    phases[dump.phase] ??= new Map();
    for (const [key, s] of Object.entries(dump.methods)) {
      const into = phases[dump.phase].get(key);
      if (!into) phases[dump.phase].set(key, { ...s, samples: [...s.samples] });
      else {
        for (const field of ['calls', 'errors', 'lazy', 'totalMs', 'selfMs', 'sql', 'selfSql', 'sqlMs', 'http']) {
          into[field] += s[field];
        }
        into.maxMs = Math.max(into.maxMs, s.maxMs);
        into.samples.push(...s.samples);
      }
    }
  }
  for (const phase of Object.values(phases)) {
    for (const s of phase.values()) {
      s.p50 = percentile(s.samples, 50);
      s.p95 = percentile(s.samples, 95);
    }
  }
  return { phases, instrumented, overhead };
}

export function coverage(inventory, run) {
  const methods = new Map(inventory.methods.map((m) => [m.key, m]));
  // Instrumented at run time but not seen in the source scan.
  for (const key of run.instrumented) if (!methods.has(key)) methods.set(key, { key });
  return [...methods.values()].map((m) => {
    const called = Object.values(run.phases).some((phase) => phase.has(m.key));
    let status = called ? 'called' : 'never called';
    if (!run.instrumented.has(m.key)) status = `not instrumented: ${m.reason ?? 'module never loaded'}`;
    return { ...m, status };
  });
}

export function slower(head, base) {
  const found = [];
  for (const phase of PHASES) {
    for (const [key, now] of head.phases[phase] ?? []) {
      const before = base.phases[phase]?.get(key);
      if (!before || now.calls < MIN_CALLS || before.calls < MIN_CALLS) continue;
      // p50: between two runners p95 moves by half on identical code.
      const time = now.p50 > before.p50 * SLOWER_RATIO && now.p50 - before.p50 > SLOWER_MS;
      const sql = now.sql / now.calls - before.sql / before.calls >= 0.5;
      if (time || sql) found.push({ phase, key, before, now });
    }
  }
  return found.sort((a, b) => b.now.totalMs - a.now.totalMs);
}

const num = (n) => (n >= 100 ? n.toFixed(0) : n.toFixed(2));
const short = (key) => key.split('#')[1];

function csv(rows, run) {
  const fields = ['calls', 'p50_ms', 'p95_ms', 'max_ms', 'total_ms', 'self_ms', 'sql', 'sql_ms', 'http', 'errors', 'lazy'];
  const header = ['file', 'method', 'private', 'status', 'boot_calls', 'seed_calls'];
  for (const phase of PHASES) header.push(...fields.map((f) => `${phase}_${f}`));
  const lines = [header.join(',')];
  for (const { key, private: isPrivate, status } of rows) {
    const [file, method] = key.split('#');
    const line = [file, method, isPrivate ? 'yes' : 'no', `"${status}"`];
    line.push(run.phases.boot?.get(key)?.calls ?? 0, run.phases.seed?.get(key)?.calls ?? 0);
    for (const phase of PHASES) {
      const s = run.phases[phase]?.get(key);
      line.push(
        ...(s
          ? [s.calls, num(s.p50), num(s.p95), num(s.maxMs), num(s.totalMs), num(s.selfMs), s.sql, num(s.sqlMs), s.http, s.errors, s.lazy]
          : fields.map(() => '')),
      );
    }
    lines.push(line.join(','));
  }
  return `${lines.join('\n')}\n`;
}

function table(entries) {
  const lines = [
    '| Method | Calls | p50 ms | p95 ms | Max ms | Total ms | Self ms | SQL/call |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const [key, s] of entries) {
    lines.push(
      `| \`${short(key)}\` | ${s.calls} | ${num(s.p50)} | ${num(s.p95)} | ${num(s.maxMs)} | ${num(s.totalMs)} | ${num(s.selfMs)} | ${(s.sql / s.calls).toFixed(1)} |`,
    );
  }
  return lines.join('\n');
}

export function rank(phase, by, limit = 15) {
  return [...phase].filter(([, s]) => by !== 'p95' || s.calls >= 5).sort((a, b) => b[1][by] - a[1][by]).slice(0, limit);
}

function section(name, run, rows) {
  const count = (test) => rows.filter((r) => test(r.status)).length;
  const called = count((s) => s === 'called');
  const out = [
    `## Run \`${name}\``,
    '',
    `Coverage: ${called} of ${rows.length} methods called (${((100 * called) / rows.length).toFixed(1)}%), ` +
      `${count((s) => s === 'never called')} never called, ${count((s) => s.startsWith('not instrumented'))} not instrumented.`,
  ];
  if (run.overhead) {
    out.push(
      `Profiler cost per call: ${run.overhead.syncUs.toFixed(1)} µs synchronous, ${run.overhead.asyncUs.toFixed(1)} µs async.`,
    );
  }
  for (const [phase, label] of [
    ['load', 'Load scenario'],
    ['walk', 'One request at a time'],
  ]) {
    const stats = run.phases[phase];
    if (!stats?.size) continue;
    for (const [by, title] of [
      ['totalMs', 'total time'],
      ['selfMs', 'self time'],
      ['p95', 'p95 (5 calls or more)'],
    ]) {
      const body = table(rank(stats, by));
      out.push('', `<details${phase === 'load' && by !== 'p95' ? ' open' : ''}><summary>${label}: top 15 by ${title}</summary>`, '', body, '', '</details>');
    }
  }
  return out.join('\n');
}

function read(dir) {
  const inventory = JSON.parse(readFileSync(join(dir, 'inventory.json'), 'utf8'));
  const dumps = readdirSync(join(dir, 'dumps')).map((f) => JSON.parse(readFileSync(join(dir, 'dumps', f), 'utf8')));
  return { inventory, run: merge(dumps) };
}

function main([out, ...specs]) {
  mkdirSync(out, { recursive: true });
  const runs = {};
  const sections = [];
  for (const spec of specs) {
    const [name, dir] = spec.split('=');
    const { inventory, run } = read(dir);
    const rows = coverage(inventory, run);
    runs[name] = run;
    writeFileSync(join(out, `methods-${name}.csv`), csv(rows, run));
    if (name !== 'base') sections.push(section(name, run, rows));
  }

  const head = ['<!-- method-profile-comment -->', '# Method profile', ''];
  head.push('Informative only, never blocks a merge. Wall-clock times on a shared runner, profiler included.');
  if (runs.head && runs.base) {
    const found = slower(runs.head, runs.base);
    head.push('', `## Slower than the base branch: ${found.length}`, '');
    if (found.length) {
      head.push('| Method | Phase | p50 ms base → head | SQL/call base → head |', '| --- | --- | ---: | ---: |');
      for (const { key, phase, before, now } of found.slice(0, 15)) {
        head.push(
          `| \`${short(key)}\` | ${phase} | ${num(before.p50)} → ${num(now.p50)} | ${(before.sql / before.calls).toFixed(1)} → ${(now.sql / now.calls).toFixed(1)} |`,
        );
      }
    }
    head.push(
      '',
      `Flagged: p50 more than ${SLOWER_RATIO} times and ${SLOWER_MS} ms above the base, or half a SQL query more per call, with ${MIN_CALLS} calls on both sides. Each side runs on its own runner: confirm a time difference with a second run.`,
    );
  }
  writeFileSync(join(out, 'summary.md'), `${[...head, '', ...sections].join('\n')}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
