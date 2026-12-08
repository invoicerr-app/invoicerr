// Preload (`node --require`) that records a CPU profile of the process between two SIGUSR2
// signals: the first starts the profiler, the second writes the profile to CPU_PROFILE_OUT. Used by
// load-profile.yml so the profile covers the load window only, not the boot or the seed.
'use strict';

const inspector = require('node:inspector');
const { writeFileSync } = require('node:fs');

const out = process.env.CPU_PROFILE_OUT;
if (!out) throw new Error('cpu-profile: CPU_PROFILE_OUT is not set');

const session = new inspector.Session();
session.connect();
let running = false;

process.on('SIGUSR2', () => {
  if (!running) {
    running = true;
    session.post('Profiler.enable', () => {
      session.post('Profiler.start', (err) => {
        if (err) console.error('cpu-profile: could not start', err);
        else console.log('cpu-profile: started');
      });
    });
    return;
  }
  running = false;
  session.post('Profiler.stop', (err, result) => {
    if (err) {
      console.error('cpu-profile: could not stop', err);
      return;
    }
    writeFileSync(out, JSON.stringify(result.profile));
    console.log(`cpu-profile: wrote ${out}`);
  });
});
