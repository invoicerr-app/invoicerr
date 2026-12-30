// Preload (`node --require`) that times every method of the backend's services, processors and
// @Injectable classes, private ones included. Nothing in backend/src knows about it: without this
// preload there is no cost and no behaviour change.
//
// METHOD_PROFILE_OUT      directory receiving one JSON dump per process and phase
// METHOD_PROFILE_CONTROL  directory whose `phase` file names the current phase (boot until written)
//
// Times are wall-clock: an async method's duration includes its I/O and the wait for the event loop.
'use strict';

const { AsyncLocalStorage, AsyncResource } = require('node:async_hooks');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const SAMPLES = 5000;

function createProfiler() {
  const als = new AsyncLocalStorage();
  const now = () => performance.now();
  let stats = new Map();
  let unattributed = { sql: 0, sqlMs: 0 };

  // A frame that already returned can still be the async context of a timer or a queue consumer it
  // started: what runs there later is not its child.
  const current = () => {
    const frame = als.getStore();
    return frame && !frame.ended ? frame : undefined;
  };

  function entry(key) {
    let s = stats.get(key);
    if (!s) {
      s = { calls: 0, errors: 0, lazy: 0, totalMs: 0, selfMs: 0, maxMs: 0, sql: 0, selfSql: 0, sqlMs: 0, http: 0, samples: [] };
      stats.set(key, s);
    }
    return s;
  }

  // Length covered by the children, which may overlap (Promise.all).
  function covered(intervals, start, end) {
    intervals.sort((a, b) => a[0] - b[0]);
    let total = 0;
    let reached = start;
    for (const [from, to] of intervals) {
      const low = Math.max(from, reached);
      const high = Math.min(to, end);
      if (high > low) {
        total += high - low;
        reached = high;
      }
    }
    return total;
  }

  function finish(frame, failed, lazy) {
    const end = now();
    frame.ended = true;
    const ms = end - frame.start;
    const s = entry(frame.key);
    s.calls++;
    if (failed) s.errors++;
    if (lazy) s.lazy++;
    // A recursive call is already inside its outer call's total.
    if (!frame.recursive) {
      s.totalMs += ms;
      s.sql += frame.sql;
      s.sqlMs += frame.sqlMs;
      s.http += frame.http;
    }
    s.selfSql += frame.selfSql;
    s.selfMs += Math.max(0, ms - covered(frame.children, frame.start, end));
    s.maxMs = Math.max(s.maxMs, ms);
    if (s.samples.length < SAMPLES) s.samples.push(ms);
    else {
      const i = Math.floor(Math.random() * s.calls); // NOSONAR - reservoir sampling
      if (i < SAMPLES) s.samples[i] = ms;
    }
    if (frame.parent && !frame.parent.ended) frame.parent.children.push([frame.start, end]);
  }

  function call(key, fn, self, args) {
    const parent = current();
    let recursive = false;
    for (let f = parent; f && !recursive; f = f.parent) recursive = f.key === key;
    const frame = { key, parent, recursive, start: now(), children: [], sql: 0, selfSql: 0, sqlMs: 0, http: 0, ended: false };
    let result;
    try {
      result = als.run(frame, () => Reflect.apply(fn, self, args));
    } catch (err) {
      finish(frame, true);
      throw err;
    }
    // Native promises only. Calling `then` on a lazy thenable (a PrismaPromise handed to
    // `$transaction([...])`) would run it outside its transaction.
    if (result instanceof Promise) {
      return result.then(
        (value) => {
          finish(frame, false);
          return value;
        },
        (err) => {
          finish(frame, true);
          throw err;
        },
      );
    }
    finish(frame, false, typeof result?.then === 'function');
    return result;
  }

  function wrap(key, fn) {
    const wrapper = function (...args) {
      return call(key, fn, this, args);
    };
    Object.defineProperty(wrapper, 'name', { value: fn.name, configurable: true });
    Object.defineProperty(wrapper, 'length', { value: fn.length, configurable: true });
    // Decorators (@Cron, @OnEvent, ...) keep their metadata on the function itself.
    if (Reflect.getOwnMetadataKeys) {
      for (const k of Reflect.getOwnMetadataKeys(fn)) {
        Reflect.defineMetadata(k, Reflect.getOwnMetadata(k, fn), wrapper);
      }
    }
    return wrapper;
  }

  function query(kind, ms, frame) {
    if (!frame) {
      if (kind === 'sql') {
        unattributed.sql++;
        unattributed.sqlMs += ms;
      }
      return;
    }
    if (kind === 'sql') frame.selfSql++;
    for (let f = frame; f; f = f.parent) {
      if (kind === 'sql') {
        f.sql++;
        f.sqlMs += ms;
      } else f.http++;
    }
  }

  function instrumentPg(pg) {
    const original = pg.Client.prototype.query;
    pg.Client.prototype.query = function (...args) {
      const frame = current();
      const start = now();
      let counted = false;
      const done = () => {
        if (counted) return;
        counted = true;
        query('sql', now() - start, frame);
      };
      const last = args.at(-1);
      if (typeof last === 'function') {
        args[args.length - 1] = function (...result) {
          done();
          return Reflect.apply(last, this, result);
        };
      }
      const returned = Reflect.apply(original, this, args);
      if (returned instanceof Promise) {
        return returned.then(
          (value) => {
            done();
            return value;
          },
          (err) => {
            done();
            throw err;
          },
        );
      }
      return returned;
    };
    // A queued pool request is served from the releasing request's async context: keep the caller's.
    const connect = pg.Pool.prototype.connect;
    pg.Pool.prototype.connect = function (callback) {
      return Reflect.apply(connect, this, [callback && AsyncResource.bind(callback)]);
    };
  }

  function instrumentHttp() {
    const original = globalThis.fetch;
    globalThis.fetch = (...args) => {
      query('http', 0, current());
      return original(...args);
    };
    for (const name of ['node:http', 'node:https']) {
      const lib = require(name);
      const request = lib.request;
      lib.request = function (...args) {
        query('http', 0, current());
        return Reflect.apply(request, this, args);
      };
    }
  }

  const classFiles = new Map();
  const done = new Set();
  const methods = [];

  function wrapOwn(target, cls, file, isStatic) {
    for (const name of Object.getOwnPropertyNames(target)) {
      if (['constructor', 'prototype', 'length', 'name'].includes(name)) continue;
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      if (typeof descriptor.value !== 'function' || !descriptor.writable) continue;
      if (descriptor.value.toString().startsWith('class')) continue;
      const key = `${file}#${cls.name}.${name}`;
      Object.defineProperty(target, name, { ...descriptor, value: wrap(key, descriptor.value) });
      methods.push({ key, static: isStatic });
    }
  }

  function wrapClass(cls) {
    if (done.has(cls) || !classFiles.has(cls)) return;
    done.add(cls);
    const parent = Object.getPrototypeOf(cls);
    if (parent !== Function.prototype) wrapClass(parent);
    const file = classFiles.get(cls);
    wrapOwn(cls.prototype, cls, file, false);
    wrapOwn(cls, cls, file, true);
  }

  // `file` is the source path (src/...ts) of a module that just finished loading.
  function instrumentExports(exports, file) {
    if (!exports || typeof exports !== 'object') return;
    for (const name of Object.keys(exports)) {
      const cls = Object.getOwnPropertyDescriptor(exports, name).get ? undefined : exports[name];
      if (typeof cls !== 'function' || !cls.toString().startsWith('class')) continue;
      if (!classFiles.has(cls)) classFiles.set(cls, file);
      if (Reflect.getMetadata?.('__controller__', cls)) continue;
      if (/\.(service|processor)\.ts$/.test(file) || Reflect.getMetadata?.('__injectable__', cls)) wrapClass(cls);
    }
  }

  function take() {
    const taken = { methods: Object.fromEntries(stats), unattributed };
    stats = new Map();
    unattributed = { sql: 0, sqlMs: 0 };
    return taken;
  }

  // Cost added to one call, so the report can say how much of a hot method is the profiler.
  async function calibrate(rounds = 100000) {
    const kept = stats;
    stats = new Map();
    const sync = () => 1;
    const asyncFn = async () => 1;
    const time = async (fn) => {
      const start = now();
      for (let i = 0; i < rounds; i++) await fn();
      return ((now() - start) * 1000) / rounds;
    };
    const syncUs = (await time(wrap('calibration.sync', sync))) - (await time(sync));
    const asyncUs = (await time(wrap('calibration.async', asyncFn))) - (await time(asyncFn));
    stats = kept;
    return { syncUs, asyncUs };
  }

  return { wrap, instrumentExports, instrumentPg, instrumentHttp, take, calibrate, methods };
}

function install(out, control) {
  const root = path.join(process.cwd(), 'dist', 'src') + path.sep;
  const profiler = createProfiler();
  profiler.instrumentPg(Module.createRequire(path.join(process.cwd(), 'package.json'))('pg'));
  profiler.instrumentHttp();

  const load = Module._extensions['.js'];
  Module._extensions['.js'] = function (module, filename) {
    Reflect.apply(load, this, [module, filename]);
    if (filename.startsWith(root)) {
      const file = `src/${filename.slice(root.length).replaceAll(path.sep, '/').replace(/\.js$/, '.ts')}`;
      profiler.instrumentExports(module.exports, file);
    }
  };

  const role = path.basename(process.argv[1] ?? 'node', '.js');
  fs.mkdirSync(out, { recursive: true });
  let phase = 'boot';
  const dump = (extra) => {
    const file = path.join(out, `${role}-${process.pid}-${phase}.json`);
    fs.writeFileSync(file, JSON.stringify({ role, phase, ...profiler.take(), instrumented: profiler.methods, ...extra }));
  };

  let switching = false;
  const poll = setInterval(async () => {
    let next;
    try {
      next = fs.readFileSync(path.join(control, 'phase'), 'utf8').trim();
    } catch {
      return;
    }
    if (switching || !/^[a-z]+$/.test(next) || next === phase) return;
    switching = true;
    dump(next === 'end' ? { overhead: await profiler.calibrate() } : {});
    phase = next;
    fs.writeFileSync(path.join(control, `ack-${process.pid}`), next);
    switching = false;
  }, 100);
  poll.unref();
  console.log(`method-profile: installed (${role})`);
}

if (process.env.METHOD_PROFILE_OUT) {
  if (!process.env.METHOD_PROFILE_CONTROL) throw new Error('method-profile: METHOD_PROFILE_CONTROL is not set');
  install(process.env.METHOD_PROFILE_OUT, process.env.METHOD_PROFILE_CONTROL);
}

module.exports = { createProfiler };
