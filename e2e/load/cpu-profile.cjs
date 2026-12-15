// Preload (`node --require`) that records a CPU profile of the process over the load window only,
// not the boot or the seed. Driven by two files in CPU_PROFILE_CONTROL: creating `start` starts the
// profiler, creating `stop` writes the profile to CPU_PROFILE_OUT. Used by load-profile.yml.
//
// Files, not signals: Nest's enableShutdownHooks() closes the app on SIGUSR2, so a signal that
// started the profiler also stopped the HTTP server for the whole load window.
'use strict';

const inspector = require('node:inspector');
const { existsSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const out = process.env.CPU_PROFILE_OUT;
const control = process.env.CPU_PROFILE_CONTROL;
if (!out) throw new Error('cpu-profile: CPU_PROFILE_OUT is not set');
if (!control) throw new Error('cpu-profile: CPU_PROFILE_CONTROL is not set');

const startFile = path.join(control, 'start');
const stopFile = path.join(control, 'stop');
const session = new inspector.Session();
session.connect();
let state = 'idle';

function start() {
  state = 'starting';
  session.post('Profiler.enable', () => {
    session.post('Profiler.start', (err) => {
      if (err) {
        console.error('cpu-profile: could not start', err);
        state = 'done';
        return;
      }
      state = 'running';
      console.log('cpu-profile: started');
    });
  });
}

function stop() {
  state = 'stopping';
  session.post('Profiler.stop', (err, result) => {
    state = 'done';
    if (err) {
      console.error('cpu-profile: could not stop', err);
      return;
    }
    writeFileSync(out, JSON.stringify(result.profile));
    console.log(`cpu-profile: wrote ${out}`);
  });
}

const poll = setInterval(() => {
  if (state === 'idle' && existsSync(startFile)) start();
  else if (state === 'running' && existsSync(stopFile)) stop();
  else if (state === 'done') clearInterval(poll);
}, 200);
poll.unref();
