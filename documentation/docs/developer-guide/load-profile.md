---
sidebar_position: 16.5
---

# Load profile

`.github/workflows/load-profile.yml` runs the load-test scenario (`e2e/load/scenario.js`) with a few
virtual users against a stack that lives entirely on the GitHub runner: the built backend, Postgres,
Redis and Mailpit as service containers, and [k6](https://grafana.com/docs/k6/) as the client. While
the scenario runs, it records a CPU profile of the backend.

It answers one question: where does a request spend its time when several users work at once. It is
the tool for finding what makes a step slow under load (the invoice send, the draft PDF render)
before changing it, so a change is measured rather than guessed.

:::info[Not the reference topology]
A 4 CPU shared runner is not the topology the load-test targets are judged on. The k6 thresholds
still run and their result is shown, but a crossed threshold is a warning, never a failure of the
workflow. The numbers compare one run of this workflow with another, not with a load-test campaign
on a real cluster.
:::

## When it runs

| Event | What happens |
| --- | --- |
| Pull request to `dev` or `main` labelled `load-profile` | Profiles the pull request |
| Pull request touching `e2e/load/` or the workflow itself | Same, without the label |
| Pull request labelled `load-profile-50` | Same, with 50 virtual users for 5 minutes, the load of the reference campaign (still on a 4 CPU runner, not the reference topology) |
| **Run workflow** from the Actions tab | Profiles the chosen branch, with the number of virtual users (1 to 99, default 10) and the load window (for example `90s` or `3m`, default `3m`) |

To profile a backend change, add the `load-profile` label to its pull request.

## What it does

1. Builds and starts the backend with `e2e/load/cpu-profile.cjs` preloaded. The preload starts the
   Node profiler when a `start` file appears in its control directory (`CPU_PROFILE_CONTROL`) and
   writes the profile when a `stop` file appears, so the profile covers the load window only, not
   the boot or the seed. It uses files rather than a signal because Nest's `enableShutdownHooks()`
   closes the app on `SIGUSR2`.
2. Seeds one user per virtual user with `e2e/load/seed.js`.
3. Starts the profiler, scrapes `/api/metrics` once and discards it, runs `scenario.js` for the load
   window, scrapes again and keeps the result, then stops the profiler. A scrape resets the event loop
   lag histogram, so the kept lag percentiles cover the load window only. A failed scrape is a warning.
4. Writes the job summary: p95 and p99 of every named request against its target
   (`e2e/load/targets.js`) and the share of failed requests, produced by `e2e/load/ci-summary.js`,
   followed by the backend metrics of the kept scrape: event loop lag (p50, p99) and Schematron
   validation durations, or `Schematron validations: 0` when none ran.

The job fails only when the measurement itself is broken: the backend does not boot, the seed
fails, k6 cannot run, no profile is written, the backend no longer answers `/api/health` after the
load window, or more than 1% of the requests failed. A refused connection fails in a few
milliseconds and still counts in the request durations, so a run with failed requests can look fast
while measuring nothing. The same limit is a k6 threshold (`http_req_failed`, in
`e2e/load/targets.js`), so a campaign run on a cluster fails on it too.

## Reading the result

The `load-profile` artifact holds:

| File | Content |
| --- | --- |
| `backend.cpuprofile` | CPU profile of the backend over the load window |
| `k6.txt` | The k6 output, with its end-of-test summary |
| `summary.json` | The k6 summary export |
| `metrics.txt` | The backend's `/api/metrics` scrape at the end of the load window |
| `backend.log` | The backend's log for the whole run |

Open `backend.cpuprofile` in Chrome DevTools (Performance panel, **Load profile**) or in
[speedscope](https://www.speedscope.app/). The profile covers the Node process only: Chromium renders
PDFs in its own processes, so a PDF render shows up as the Node process waiting, and its cost is
read from the request durations instead.

The scenario downloads the invoice PDF twice: as a draft (`invoice_pdf`, rendered on demand) and
after the send reaches `sent` (`invoice_pdf_issued`, the file stored at send time). Each has its own
target.

One loop in 5 then exports the issued invoice as Factur-X (`invoice_facturx`). The seeded companies send by
plain e-mail, which builds no structured format, so this is the request that runs the Schematron
validation and fills its histogram in the job summary. Results from before this step was added are
not directly comparable.

## Method profile

Add the `profile` label to a pull request to time every method of the backend's services,
processors and `@Injectable` classes, private ones included. **Run workflow** runs it too, without
the comparison with a base branch.

`e2e/profile/method-profile.cjs` is preloaded with `node --require`. Nothing in `backend/src`
imports it, so a normal start has no extra cost. It wraps the methods as each module loads and
records calls, p50, p95, max, total time, self time (without the instrumented methods called) and
SQL queries.

Three jobs run in parallel on free runners:

| Job | Code | Data set | Load |
| --- | --- | --- | --- |
| `head` | the pull request | the `perf` seed | 10 users, 3 minutes |
| `large` | the pull request | five times the `perf` seed | 50 users, 5 minutes |
| `base` | the base branch | the `perf` seed | 10 users, 3 minutes |

Each one walks every route one request at a time (the `perf` plan), then runs the load scenario.
The larger data set applies to the route walk: the load scenario seeds its own small companies.

The pull request gets a comment with the slowest methods and those slower than the base branch. It
never blocks a merge. The `method-profile` artifact holds one CSV per job with every method,
including the ones never called and the ones that cannot be instrumented.

Reading the numbers:

- Times are wall-clock and include the profiler. Under load an async method also counts the time it
  waits for the event loop, so compare it with the one-request-at-a-time table.
- The SQL count of a method includes the methods it calls. Prisma can batch identical lookups made
  in the same tick, which credits the query to the first caller.
- A method returning a lazy Prisma query without awaiting it is timed up to the return only.
- The worker's processors run inside the API process here (`WORKER_INLINE`, the default).
- Plain exported functions are not methods and are not listed. Their time counts as self time of the
  method calling them.

