import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { coverage, merge, percentile, slower } from './report.mjs';

const { createProfiler } = createRequire(import.meta.url)('./method-profile.cjs');

test('keeps results, errors, this, and leaves lazy thenables alone', async () => {
  const profiler = createProfiler();
  class Service {
    value = 2;
    read() {
      return this.value;
    }
    async fail() {
      throw new Error('boom');
    }
    lazy() {
      return this.thenable;
    }
  }
  let ran = false;
  const thenable = {
    then: () => {
      ran = true;
    },
  };
  profiler.instrumentExports({ Service }, 'src/a.service.ts');
  const service = new Service();
  service.thenable = thenable;

  assert.equal(service.read(), 2);
  await assert.rejects(service.fail(), /boom/);
  assert.equal(service.lazy(), thenable);
  assert.equal(ran, false);
  const { methods } = profiler.take();
  assert.equal(methods['src/a.service.ts#Service.fail'].errors, 1);
  assert.equal(methods['src/a.service.ts#Service.lazy'].lazy, 1);
});

test('self time excludes children, overlapping ones counted once', async () => {
  const profiler = createProfiler();
  class Service {
    async parent() {
      await Promise.all([this.child(), this.child()]);
    }
    async child() {
      await sleep(40);
    }
  }
  profiler.instrumentExports({ Service }, 'src/a.service.ts');
  await new Service().parent();
  const { methods } = profiler.take();
  const parent = methods['src/a.service.ts#Service.parent'];
  assert.ok(parent.totalMs >= 35);
  assert.ok(parent.selfMs < 20, `self ${parent.selfMs}`);
  assert.equal(methods['src/a.service.ts#Service.child'].calls, 2);
});

test('counts SQL on the method that issued it and on its callers', async () => {
  const profiler = createProfiler();
  const pg = {
    Client: class {
      query() {
        return Promise.resolve('rows');
      }
    },
    Pool: class {
      connect(callback) {
        callback();
      }
    },
  };
  profiler.instrumentPg(pg);
  const client = new pg.Client();
  class Service {
    async outer() {
      return this.inner();
    }
    async inner() {
      return client.query('select 1');
    }
  }
  profiler.instrumentExports({ Service }, 'src/a.service.ts');
  assert.equal(await new Service().outer(), 'rows');
  await client.query('select 2');
  const taken = profiler.take();
  assert.equal(taken.methods['src/a.service.ts#Service.outer'].sql, 1);
  assert.equal(taken.methods['src/a.service.ts#Service.outer'].selfSql, 0);
  assert.equal(taken.methods['src/a.service.ts#Service.inner'].selfSql, 1);
  assert.equal(taken.unattributed.sql, 1);
});

const stats = (p95, calls, sql = 0) => ({
  calls, errors: 0, lazy: 0, totalMs: p95 * calls, selfMs: 0, maxMs: p95, sql, selfSql: sql, sqlMs: 0, http: 0,
  samples: Array(calls).fill(p95),
});
const run = (methods) =>
  merge([{ phase: 'load', methods, instrumented: Object.keys(methods).map((key) => ({ key })) }]);

test('report: percentiles, coverage and what got slower', () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  const head = run({ 'f#A.slow': stats(30, 20), 'f#A.queries': stats(1, 20, 40), 'f#A.same': stats(10, 20) });
  const base = run({ 'f#A.slow': stats(10, 20), 'f#A.queries': stats(1, 20, 20), 'f#A.same': stats(10, 20) });
  assert.deepEqual(slower(head, base).map((s) => s.key).sort(), ['f#A.queries', 'f#A.slow']);
  const rows = coverage({ methods: [{ key: 'f#A.slow' }, { key: 'f#A.arrow', reason: 'field' }] }, head);
  assert.equal(rows.find((r) => r.key === 'f#A.slow').status, 'called');
  assert.equal(rows.find((r) => r.key === 'f#A.arrow').status, 'not instrumented: field');
});
