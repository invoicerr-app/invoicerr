# Load test: how much machine Invoicerr needs per active user

Measures CPU, memory, latency and queue backlog of a full Invoicerr install (API, workers, Postgres,
Redis, OCR) while N people invoice as fast as the per-client rate limit allows. It exists to size a node from a measurement rather
than from a pod count, and to tell whether a change — a faster OCR, a lighter PDF path — actually
moved anything.

One command creates a throwaway Scaleway cluster, deploys the chart on it, seeds the users, runs the
stages, writes the report and **destroys the cluster**:

```bash
node --env-file=<file holding the Scaleway key> loadtest.js
# or, from this directory:
npm run loadtest
```

The cluster is looked up by name (`invoicerr-loadtest`): a second run reuses the one already there
rather than paying for a second. It is destroyed when the run ends, failure included, unless
`--keep` is passed; `npm run loadtest -- --destroy` then removes it and prints what the project
still holds.

## Everything JavaScript

| File | What it is |
|---|---|
| `loadtest.js` | the command above: cluster, deploy, seed, stages, report, teardown |
| `scenario.js` | the k6 script — one virtual user's loop |
| `seed.js` | creates N users, each with a German company, 3 clients and 3 articles |
| `report.js` | writes `REPORT.md` for a run, or compares two runs |
| `lib/cluster.js` | Scaleway's public API: create, wait, kubeconfig, destroy, what the project holds |
| `lib/k8s.js` | kubectl/helm: deploy, sample `kubectl top`, read the queue and Postgres connections |
| `lib/report.js` | CSV + k6 summaries → tables |
| `values-loadtest.yaml` | the Helm values for the throwaway install |
| `scanned-supplier-invoice.pdf` | an image-only PDF, so the OCR step really runs OCR |

## The scenario

Each loop (`scenario.js`), per virtual user:

1. dashboard: `get-session`, `company/info`, `documents/dashboard`;
2. lists: quotes, invoices, clients;
3. a 5-line quote, converted to an invoice;
4. the draft invoice's PDF (synchronous Chromium render in the api pod), then `send` — numbering,
   Chromium render in a worker, archive, e-mail — polled until `sent`, then the issued PDF downloaded
   and, one loop in 5, the Factur-X exported (Schematron validation and a Chromium render in the api
   pod);
5. every 5th loop: a scanned supplier invoice uploaded for OCR (skipped with `--no-scan`).

Results from before the Factur-X export was added are not directly comparable.

Each virtual user has its own seeded user and company. Germany is used because its channel policy
imposes no transmission channel, so `send` goes through the whole render path and ends in e-mail.

A virtual user only waits when a loop is shorter than `PACE` (2 s by default, see below), so it is
worth many real customers: read the `sent/min` column
rather than the VU count when comparing against real usage.

## Latency targets

Every named request is judged on its own, not only the overall latency: an overall p95 can sit well
under target while a step that runs once per loop is far above it. The targets live in `targets.js`,
which both the k6 thresholds and the report read:

| Request | p95 | p99 |
|---|---|---|
| every named request except the two below | < 500 ms | < 1 s |
| `invoice_pdf` (synchronous Chromium render, tracked separately) | < 2 s | < 4 s |
| `invoice_facturx` (on-demand Factur-X: validation and render) | < 2 s | < 4 s |

A breached target makes `k6 run scenario.js` exit with code 99 once the stage is over; the stage is
not cut short. A step with no sample (the OCR steps when the run has no scan) is not judged.
`loadtest.js` keeps running its remaining stages either way, so read the verdicts in the report.

How to read a failure:

- k6's own summary (`k6-<stage>.txt`) lists each threshold under its request, `✓` or `✗`, with the
  measured value, e.g. `✗ 'p(95)<500' p(95)=613.85ms` under `http_req_duration{name:invoice_send}`.
  In `k6-<stage>.json` the same breach shows as `"p(95)<500": true` (true means crossed).
- `REPORT.md`'s per-step table carries the target and a `pass` / `fail` column per request.
- A p95 breach means the request is slow for many users; a p99 breach with a good p95 usually means
  stalls (a saturated pool, a queue, a garbage collection), so look at the CPU and queue columns of
  the same stage before profiling the route itself.

## Options

```
--stages 1,2,10,50     virtual users per stage
--duration 5m          length of each stage
--users 50             users to seed (defaults to the largest stage)
--node BASIC2-A6C-24G  Scaleway node type to measure
--image <ref>          image repository or digest to deploy (e.g. a branch build to compare)
--set a=b              extra Helm --set, repeatable (e.g. --set worker.replicaCount=6)
--out results/<name>   where to write the run
--scan <file>          the PDF used for the OCR step / --no-scan to skip it
--keep                 leave the cluster running
--destroy              destroy the named cluster, then exit
--reuse-ip <ip>        load an instance already running, create nothing
--spread-across-nodes  podAntiAffinity so api replicas prefer separate nodes (needs --nodes > 1)
--ocr-pool <type>      a second, single-node pool tainted for the OCR pod alone
--kill-a-node-at <dur> mid-run (e.g. 3m), delete one pool node and time the Ready-count recovery
```

Comparing a change:

```bash
npm run loadtest -- --image ghcr.io/invoicerr-app/invoicerr@sha256:<new> --out results/after --keep
npm run loadtest:compare -- results/<before> results/after
```

## Credentials

The Scaleway key is never read from this repository. Put `SCW_SECRET_KEY`,
`SCW_DEFAULT_PROJECT_ID` and `SCW_DEFAULT_ORGANIZATION_ID` in a file of your own and pass it with
`node --env-file=…`. The key needs, on the load-test project alone: `KubernetesFullAccess`,
`InstancesFullAccess`, `BlockStorageFullAccess`, `LoadBalancersFullAccess`, `VPCFullAccess` and
`PrivateNetworksFullAccess`.

Use a project of its own, so deleting the project deletes everything the test could have left.

`users.json` inside a run directory holds throwaway credentials and live session cookies; run
directories keep their `kubeconfig` and `secrets.yaml` too. All three are git-ignored.

## Nothing leaves the cluster

- mail goes to an in-cluster Mailpit;
- no company has a transmission channel configured (Germany: e-mail);
- billing is off (`WARNING__ENABLE_BILLING_FOR_USERS__WARNING` unset), so Stripe is never called;
- archives and uploads stay on the node's own disk.

## Mailpit between series

Every `send` leaves one message with its PDF attached in Mailpit. A Mailpit that keeps them all
grows on the node's disk for the whole campaign, and the node then slows everything else on it,
`invoice_pdf` included, although that step sends no mail. Two rules, whatever hosts the test:

- **Empty Mailpit before each series**, so every series starts from the same state:

  ```bash
  curl -fsS -X DELETE http://<mailpit>:8025/api/v1/messages
  ```

  With no body, this deletes every message. Inside the harness's cluster, reach it with
  `kubectl -n invoicerr port-forward svc/mailpit 8025:8025` first (the run directory holds its `kubeconfig`).
- **Cap its mailbox or give it a volume.** Mailpit keeps at most `MP_MAX_MESSAGES` messages (500
  by default, pruned every minute); `0` means no limit. Never run a series with `0` and no volume,
  and with a volume, size it for the messages the series will send.

The Mailpit this harness deploys (`lib/k8s.js`) keeps the default cap and no volume. Each run gets a
fresh cluster, but the stages of one run share the same Mailpit. An install outside this harness
(its manifests live with that hosting, not in this repository) needs both rules applied there.

## What a run directory holds

| File | Content |
|---|---|
| `REPORT.md` | the summary tables |
| `k6-<stage>.json` / `.txt` | k6's own summary, with one latency line and its threshold verdicts per step |
| `pods.csv`, `nodes.csv` | `kubectl top` every 15 s |
| `queue.csv` | `document-action` queue depth and Postgres connections every 15 s |
| `stage-end.csv` | the queue when k6 stopped, and how long it took to drain |
| `node-kill.csv` | `--kill-a-node-at` only: when a node was killed, which one, and when the cluster showed a Ready node count again |
| `project-after.json` | what the Scaleway project still held after teardown |

## Things this harness works around, on purpose

- **Rate limits.** Nest's throttler allows 120 requests per minute per client IP and per route. k6
  sends one `X-Forwarded-For` per virtual user, and `trustProxyHops: "2"` makes that address the
  client IP, so each virtual user gets its own bucket as a distinct person would. One loop calls the
  document-action route three times, so a loop under 1.5 s exceeds that bucket and the rest of the
  run measures the throttler: `PACE` (seconds, default 2) is the shortest a loop may take, a loop cut
  short by a failed step included. A 429 still counts as a failed request. `PACE=0` removes the floor.
- **Sign-in.** better-auth's own limiter (3 sign-ins per 10 s) keys on the raw `X-Forwarded-For`
  header, which always holds two entries behind the in-pod nginx, so the cap lands on the whole
  instance rather than on each client. Runs therefore reuse the sessions created at seed time;
  `LOGIN=1` makes k6 sign in anyway.
- **The session cookie** is `__Secure-better-auth.session_token` with the Secure flag in production,
  so it is replayed by hand over plain http.
- **First install uses `--no-hooks`.** The chart's pre-install hook runs migrations before the
  bundled Postgres exists, so a fresh install with `postgresql.enabled` cannot succeed with hooks
  on. The upgrade that follows runs the same hook once the database answers.
- **Postgres and Redis persistence are off** in `values-loadtest.yaml` — see the comment there for
  the two chart defects that avoids on real block storage.
