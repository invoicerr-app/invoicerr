
# Latency targets on the current backend, CI runner, December 2026

Every named request of `scenario.js` now has its own p95 and p99 target (`targets.js`). The last
complete measurement of the current backend is the `Load profile` workflow, run
[49484539209](https://github.com/invoicerr-app/invoicerr/actions/runs/49484539209) on commit
`63d2eb9d`: 10 virtual users for 3 minutes on a 4 CPU GitHub runner, backend, Postgres, Redis and
Mailpit on the same runner, one process for api and workers, no OCR. Raw output in
`results/ci-runner-10vu`.

> **Not the reference topology.** This is not T0. T0 ran 50 virtual users against three api
> replicas on a 6 vCPU node shared with OCR. These figures say the backend meets its targets when it
> is not saturated; they do not say it meets them under the reference load. That run is still to be
> done, see below.

| Request | p95 | p99 | Target p95 / p99 | Verdict | T0 p95 / p99 |
|---|---|---|---|---|---|
| `invoice_send` | 134.8 ms | 172.1 ms | 500 ms / 1 s | pass | 530 ms / 945 ms |
| `invoice_pdf` (draft, rendered on demand) | 252.8 ms | 584.9 ms | 2 s / 4 s | pass | 3 913 ms / 6 708 ms |
| `invoice_pdf_issued` (archived copy) | 3.2 ms | 9.7 ms | 500 ms / 1 s | pass | not measured |
| `quote_create` | 53.1 ms | 62.7 ms | 500 ms / 1 s | pass | |
| `quote_convert` | 52.4 ms | 62.8 ms | 500 ms / 1 s | pass | |
| `dashboard` | 56.1 ms | 69.8 ms | 500 ms / 1 s | pass | |
| `list_clients` | 34.5 ms | 49.8 ms | 500 ms / 1 s | pass | |
| `list_invoices` | 24.8 ms | 36.9 ms | 500 ms / 1 s | pass | |
| `list_quotes` | 24.0 ms | 35.4 ms | 500 ms / 1 s | pass | |
| `session` | 25.6 ms | 35.0 ms | 500 ms / 1 s | pass | |
| `company_info` | 21.9 ms | 36.1 ms | 500 ms / 1 s | pass | |
| `poll_invoice` | 4.1 ms | 7.4 ms | 500 ms / 1 s | pass | |

10 800 requests, 0 failed, 900 complete loops. A send reaches `sent` in 1 s (`send_to_sent`, p99 1 s).

### Same runner, 50 virtual users

The `Load profile` run [49736520735](https://github.com/invoicerr-app/invoicerr/actions/runs/49736520735)
on commit `e3418820` used the reference campaign's load, 50 virtual users for 5 minutes, on the same
4 CPU runner and the same single-process stack. Raw output in `results/ci-runner-50vu`. It is still
not the reference topology: one process instead of three api replicas, no OCR.

| Request | p95 | p99 | Target p95 / p99 | Verdict | T0 p95 / p99 |
|---|---|---|---|---|---|
| `invoice_send` | 157.2 ms | 205.1 ms | 500 ms / 1 s | pass | 530 ms / 945 ms |
| `invoice_pdf` (draft, rendered on demand) | 263.1 ms | 1 613 ms | 2 s / 4 s | pass | 3 913 ms / 6 708 ms |
| `invoice_pdf_issued` (archived copy) | 21.9 ms | 30.8 ms | 500 ms / 1 s | pass | not measured |
| `quote_create` | 60.4 ms | 193.4 ms | 500 ms / 1 s | pass | |
| `quote_convert` | 58.5 ms | 190.4 ms | 500 ms / 1 s | pass | |
| `dashboard` | 60.2 ms | 206.3 ms | 500 ms / 1 s | pass | |
| `list_clients` | 30.8 ms | 86.8 ms | 500 ms / 1 s | pass | |
| `list_invoices` | 23.3 ms | 39.9 ms | 500 ms / 1 s | pass | |
| `list_quotes` | 22.8 ms | 47.0 ms | 500 ms / 1 s | pass | |
| `session` | 31.6 ms | 241.9 ms | 500 ms / 1 s | pass | |
| `company_info` | 24.8 ms | 136.6 ms | 500 ms / 1 s | pass | |
| `poll_invoice` | 23.6 ms | 39.0 ms | 500 ms / 1 s | pass | |

42 157 requests, 0 failed, 2 566 complete loops, every threshold passes. The backend process is
idle 34.9 % of the profile's samples, against 67.5 % at 10 virtual users.

- **The draft PDF's tail grows first.** Its p99 goes from 585 ms to 1.6 s while its p95 barely
  moves: some requests wait for a render slot. Still under the 4 s target on this runner.
- **The send pipeline is where 50 users queue.** The request itself stays under 210 ms at p99, but
  a send now takes 5.1 s (median) to 7.0 s (p99) to reach `sent` (`send_to_sent`), against 1 s at
  10 virtual users: the render, archive and email work waits in the worker queue. No target covers
  this delay today.

## Where the time goes

The CPU profile of the backend over the same window (`backend.cpuprofile` in the run's artifact)
shows the process idle 67.5 % of the time. The send path, from the action to the archive and the
email, is under 1 % of the samples in total (`runAsyncSendAction` 0.5 %, `sendDocumentInstanceEmail`
0.3 %, `performInvoiceSend` 0.1 %). The PDF path on the Node side (`renderPdf`,
`renderDocumentInstance`) is under 1 % as well: the render itself runs in the Chromium process,
which this profile does not cover.

- **`invoice_send` does no heavy work in the request.** The render, the archive and the email run
  in the worker after the request returns. At T0 the same request was 530 ms at p95 with every core
  busy (5.6 vCPU of 6), so the most likely cause then was waiting for a core behind PDF renders and
  OCR, not the route's own code. This is a reading of the two runs, not something either run proves.
- **An issued invoice's PDF is no longer rendered.** Once a send has archived it, the download
  serves the archived copy (`rendering/archived-pdf-policy.ts`): 3.2 ms at p95 against 253 ms for a
  draft render. Drafts still render on demand.

## Still to measure

- The reference topology (one 6 vCPU node, three api replicas, OCR on the same node, 50 virtual
  users for five minutes) on the current image, with `loadtest.js`, so the per-request verdicts
  above can be compared with T0 under the same load.
- The share of a draft PDF's time spent waiting for a free render slot versus rendering, under that
  load: the Node profile cannot see inside Chromium.

---

# Which machines to buy — campaign of 22-23 September 2026

Nine runs, one variable at a time, same image (`sha256:e5f172e9…`, the asynchronous OCR capped at
two), same chart, same k6 scenario, 50 virtual users for five minutes each. A virtual user invoices
without a pause — roughly one invoice every 2.5 s — so read the invoices/5 min column against your
own expected volume, never the virtual-user count.

Prices are the cloud provider's own public list prices at the time, monthly, excluding VAT. Every cluster was created for the run
and destroyed after it.

| Run | €/month | Invoices / 5 min | p95 PDF | p95 scan wait | peak CPU | peak RAM | 429 | lost work |
|---|---|---|---|---|---|---|---|---|
| T0 — 1 × 6 vCPU/12 GB, 3 api, OCR on the same node (reference) | 57.60 | **522** | 3913 ms | 199.2 s | 5.6 vCPU | 4.6 GiB | 0 | 0 |
| T5 — 6 vCPU + a 2 vCPU node for OCR | 82.79 | **590** | 3467 ms | 168.3 s | 6.2 vCPU | 4.6 GiB | 5 | 0 |
| T3b — reference node, 6 api replicas | 57.60 | **536** | 4431 ms | 198.1 s | 5.8 vCPU | 6.6 GiB | 0 | 0 |
| T3a — reference node, 1 api at PDF_RENDER_CONCURRENCY=12, 3Gi | 57.60 | **540** | 7136 ms | 183.8 s | 5.9 vCPU | 3.7 GiB | 76 | 0 |
| T8 — 4 vCPU api/workers + 2 vCPU OCR | 62.93 | **504** | 5849 ms | 181.2 s | 4.6 vCPU | 5.3 GiB | 0 | 0 |
| T4 — 2 × 4 vCPU, one node killed mid-run | 75.48 | **463** | 3576 ms | 243.9 s | 6.2 vCPU | 6.3 GiB | 0 | 0 |
| T7 — 3 × 2 vCPU | 75.57 | **453** | 5683 ms | 233.0 s | 4.8 vCPU | 6.3 GiB | 0 | 0 |
| T1 — 1 × 4 vCPU | 37.74 | **440** | 7122 ms | 233.4 s | 3.9 vCPU | 4.9 GiB | 0 | 0 |
| T2 — 1 × 2 vCPU | 25.19 | **299** | 14.8 s | 199.8 s | 2.0 vCPU | 4.5 GiB | 9 | 0 |
| T6 — 1 × 2 vCPU, autoscaling 1→3 | 25.19 | **152** | 15.9 s | 0 ms | 2.0 vCPU | 4.7 GiB | 5595 | 0 |

**No work was ever lost.** Across every run, in every topology, zero invoices failed to send and
zero scans failed to extract. Every figure in the 429 column is the instance-wide rate limit that
[#411](https://github.com/invoicerr-app/invoicerr/pull/411) fixes — never a dropped document.

## What the numbers say

### Give the OCR its own machine before buying anything else

T5 is the best result of the campaign: moving OCR to a 2 vCPU node of its own bought **13 % more
throughput and the fastest PDFs**, for 25 €/month. On a single node, OCR competes with the
invoicing path for the same cores — measured directly: the same node does 1 302 invoices/5 min with
OCR off (22/09) against 522 with it on.

### Replicas beat both a bigger machine and a bigger setting

| | invoices/5 min | p95 PDF |
|---|---|---|
| 3 api replicas (T0) | 522 | **3.9 s** |
| 6 api replicas (T3b) | 536 | 4.4 s |
| 1 api replica, `PDF_RENDER_CONCURRENCY=12` (T3a) | 540 | 7.1 s |
| 1 api replica, 12 vCPU node (22/09) | 587 | 7.1 s |

Three replicas is where the curve flattens: six add nothing but memory. And one process at
concurrency 12 renders no faster than one process at concurrency 4 — Node runs those twelve renders
concurrently, not in parallel. **A trap worth knowing: at the chart's default 768Mi, that same
setting OOMKills the pod three times over** (`results/t3a-oomkilled-768mi`); raising it means raising
memory too.

### Scattering across small machines costs more and delivers less

3 × 2 vCPU (T7) is 18 €/month dearer than one 6 vCPU node and delivers 13 % fewer invoices.
Postgres and Redis still live on one node, so the extra machines mostly add network hops.

### Losing a node costs throughput, not data

T4 killed one of two nodes in the middle of the run. Throughput fell while the provider reprovisioned,
**and not one invoice was lost**. Redundancy buys continuity of service, not correctness.

### Autoscaling does not answer this workload

T6 never grew past one node: the Kubernetes autoscaler reacts to pods that cannot be **scheduled**,
not to pods that are merely **slow**. A saturated CPU with all pods running is invisible to it.
Autoscaling here would need a horizontal pod autoscaler on CPU plus room to put those pods — and a
node still takes minutes to join, so it answers a daily curve, never a three-minute burst.

### Where the floor is

| Users | Machine | €/month | Result |
|---|---|---|---|
| ~10 | 1 × 2 vCPU / 8 GB | 25.19 | 236 invoices/5 min, PDF p95 **2.0 s** — comfortable |
| 50 | 1 × 2 vCPU / 8 GB | 25.19 | PDF p95 **14.8 s** — broken |
| 50 | 1 × 4 vCPU / 8 GB | 37.74 | PDF p95 7.1 s — poor |
| 50 | 1 × 6 vCPU / 12 GB | 57.60 | PDF p95 3.9 s — the floor for this load |

## Recommendation, per role

- **API and workers: one `BASIC2-A6C-12G` (6 vCPU / 12 GB), 57.60 €/month, with 3 api replicas and
  3 workers.** Peak memory across every pod never passed 6.6 GiB, so 12 GB is right and 24 GB is
  wasted money.
- **OCR: its own `BASIC2-A2C-8G`, 25.19 €/month**, as soon as received-invoice scanning is a real
  feature rather than a demo. It is the single best euro in this campaign.
- **Starting smaller is legitimate**: `BASIC2-A2C-8G` alone at 25.19 €/month holds ten hammering
  users, which is far beyond a first year of real customers. Move up when p95 PDF passes ~2 s.
- **Not yet answered**: a horizontal pod autoscaler on CPU (T6 shows the node autoscaler alone is
  the wrong tool), and anything above 50 hammering users.

## Two things that block scaling out, not measured before

- **Multi-node requires object storage.** With `archive.storage=local` or
  `documents.inbound.storage=local`, the documents PVC is ReadWriteOnce: a pod scheduled on a second
  node never starts (`FailedAttachVolume`). T4 and T7 only ran once both stores pointed at S3
  object storage. This is in the chart's own comments, and it is now measured.
- **Image pull dominates a new node's first minutes.** The application image is 1.9 GB and the
  kubelet pulls serially, so a node added to a pool needs several minutes before it serves anything
  — the same delay that makes autoscaling useless against a burst.


---

# Earlier campaign — 22 September 2026


Measured on throwaway managed Kubernetes clusters (Paris, mutualized control plane), one node each,
image `ghcr.io/invoicerr-app/invoicerr:v2.0.0-alpha.1` pinned by digest
(`sha256:0dcf8588…`), chart `deploy/helm/invoicerr` with its bundled Postgres and Redis, 1 api pod
and 3 worker pods — the beta's own shape. k6 ran from a laptop outside the cluster. Mail went to an
in-cluster Mailpit; no transmission channel, no billing, nothing left the cluster.

Raw data is in `results/`; the harness that produced it is described in `README.md`.

**One virtual user = one person invoicing with no pause at all**, roughly one invoice every 2.5 s.
Compare real usage against the `sent/min` column, not against the number of virtual users.

## What was actually proven

- **Chromium renders on arm64.** The first invoice sent produced a real two-page PDF with correct
  totals (1 150.00 € net, 218.50 € VAT), delivered to Mailpit. The ARM node was never run before.
- **OCR runs on arm64** once `ocr-image` gained an arm64 manifest (2026-09-22): a scanned,
  image-only PDF came back with supplier, invoice number and date extracted by `local-ocr`.
- **No send ever failed** in any stage that stayed up: 0 `send_failed`, 0 timeouts, and the
  `document-action` queue was empty within 1–2 s of the load stopping, at every level.

## The numbers

### Without OCR — what the invoicing path itself costs (`results/run2-no-ocr`)

BASIC2-A6C-24G (arm64, 6 vCPU, 24 GB), 5 minutes per stage.

| Users (no pause) | sent/min | p95 lists | p95 PDF | p95 send call | send→sent | node CPU peak | node RAM peak | queue at end | errors |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 33 | 41 ms | 453 ms | 81 ms | 1.03 s | 1.5 / 6 vCPU | 3.6 GiB | empty | 0 |
| 2 | 62 | 60 ms | 563 ms | 76 ms | 1.04 s | 2.0 / 6 vCPU | 3.7 GiB | empty | 0 |
| 10 | 233 | 93 ms | 1.09 s | 267 ms | 1.09 s | 5.3 / 6 vCPU | 3.8 GiB | empty | 307 × 429 on `get-session` |
| 50 | 258 | 227 ms | 10.2 s | 588 ms | 2.24 s | 5.7 / 6 vCPU | 3.8 GiB | empty | 372 × 429 on `get-session` |

Memory per role at 50 users, peak: api 721 MiB, the three workers 1 685 MiB together, Postgres
121 MiB, Redis 25 MiB. **The 24 GB node never used more than 3.8 GiB, system included.**

### With OCR — where it breaks (`results/run1-1api-3workers`)

Same node, same stages, plus one scanned supplier invoice uploaded every fifth loop.

| Users | OCR upload p95 | node CPU peak | node RAM peak | outcome |
|---|---|---|---|---|
| 1 | 3.8 s | 1.5 vCPU | 2.8 GiB | fine |
| 2 | 3.9 s | 2.3 vCPU | 3.1 GiB | fine |
| 10 | 59.5 s | 6.0 / 6 vCPU | 4.9 GiB | 2 uploads of 52 hit the 60 s timeout |
| 50 | — | 6.0 / 6 vCPU | **22.3 GiB** | the node ran out of memory; see below |

At 50 users the OCR pod alone reached 19 GiB. The kubelet evicted it, Postgres's liveness probe
(`pg_isready`, 1 s timeout) failed under the pressure, Postgres restarted, and every subsequent
request answered 401 — the stage measured the collapse, not the application.

## What saturates first

1. **OCR, by a wide margin.** One pod, `ocrmypdf`, no concurrency cap and — in the chart —
   `ocr.resources: {}`, so no memory limit either. It saturates the six cores at ten users and
   takes the whole node's memory at fifty.
2. **PDF rendering, second.** With OCR out of the picture, the synchronous render in the api pod is
   what queues: p50 goes from 0.41 s (1 user) to 0.83 s (10) to 9.5 s (50), while the send call
   itself stays under 0.6 s. The api pod renders at `PDF_RENDER_CONCURRENCY` (4 by default).
3. **CPU, not memory, and not Postgres.** Postgres peaked at 21 connections of the 100 a stock
   instance allows, and at 121 MiB. The queue never backed up.

## Two limits that will hit real users, not just this test

- **The whole instance is capped at 100 requests per 10 s on `/api/auth/*`, all clients together.**
  Measured: 150 concurrent `get-session` calls from 150 distinct client addresses → 100 answered,
  50 refused with 429; the same 150 calls from a single address → exactly the same split. The cause
  is better-auth's own limiter, which reads the client address from `X-Forwarded-For` only when
  that header holds a single entry — behind the in-pod nginx it always holds two. The SPA calls
  `get-session` on every page load, so this is roughly ten page loads per second for the entire
  deployment.
- **Sign-in is capped at 3 per 10 s for the whole instance**, for the same reason: eight sign-ins
  from eight distinct addresses, the fourth onwards refused. A morning where thirty people log in
  at once means most of them retrying.

Both are a fixed `rateLimit` away in `backend/src/lib/auth.ts`, or a `customRules`/`ip` resolver
that reads the real client address. Neither is a load-test artefact.

## Three chart defects found on the way

1. **A fresh install with `postgresql.enabled: true` cannot succeed.** The `catalogs-release`
   pre-install hook runs `prisma migrate deploy` before the bundled Postgres exists, and fails
   `P1001: Can't reach database server`. Only ever installed on kind, where the same race happened
   to be won. Workaround used here: `--no-hooks` on the first install, then `helm upgrade`.
2. **The bundled Postgres cannot start on real block storage.** The PVC is mounted directly as
   `PGDATA`, and `initdb` refuses a directory containing `lost+found`. It needs a subdirectory
   (`PGDATA=/var/lib/postgresql/data/pgdata`).
3. **The bundled Redis cannot write to its own volume.** `bitnami/redis` runs as uid 1001 and the
   chart sets no `fsGroup`, so `mkdir /bitnami/redis` fails with permission denied.

All three are dev/kind-only paths — production uses an external Postgres and Redis — but they make
the chart's own `postgresql.enabled` path unusable anywhere else.

Also worth fixing: `ocr.resources` and the bundled Postgres/Redis probes (`timeoutSeconds` is left
at 1 s, which is what turned a busy node into a database restart).

## Does a bigger node help? (`results/run3-12core`)

BASIC2-A12C-24G (arm64, 12 vCPU, 24 GB), same chart, same stages, no OCR.

| Users | sent/min | p95 PDF | send→sent p95 | node CPU peak |
|---|---|---|---|---|
| 10 | 264 (6 vCPU node: 233) | 893 ms (1.09 s) | 1.07 s (1.09 s) | 6.5 / 12 vCPU |
| 50 | 352 (6 vCPU node: 258) | 7.07 s (10.2 s) | 1.12 s (2.24 s) | **7.9 / 12 vCPU** |

Twice the cores bought 36 % more throughput, and the node was no longer the thing running out: at
fifty users it sat at 7.9 of 12 vCPU while PDFs still took seven seconds. **The ceiling is one api
pod rendering four PDFs at a time** (`PDF_RENDER_CONCURRENCY`, default 4), not the machine.

## Sizing

What was measured, per node, with 1 api pod and 3 workers:

| Node | arch | vCPU / RAM | €/month (excl. VAT) | sustained | at 50 users |
|---|---|---|---|---|---|
| BASIC2-A6C-24G (today's candidate) | arm64 | 6 / 24 | 65.92 | **233 invoices/min** at 10 users, CPU 5.3/6 | 258/min, PDF p95 10.2 s |
| BASIC2-A12C-24G | arm64 | 12 / 24 | 115.19 | 264/min at 10 users, CPU 6.5/12 | 352/min, PDF p95 7.1 s |

Reading it as a purchase:

1. **Ten users hammering — 233 invoices a minute — fit in six ARM cores.** That is about 14 000
   invoices an hour, far past anything the beta will see. The binding resource is CPU.
2. **The 24 GB are wasted.** Peak memory across every pod, system included, was 3.8 GiB — and that
   was with Chromium rendering continuously. `BASIC2-A6C-12G` (6 vCPU, 12 GB, **57.60 €/month**)
   holds the same load for 8.32 €/month less, and leaves 3× headroom on memory.
   → **For ten hammering users: `BASIC2-A6C-12G`, 57.60 €/month.** Nothing smaller was measured, so
   anything below six cores is a guess, not a number.
3. **For fifty hammering users, buying a bigger node is the wrong move.** The 12-core node costs
   49 € more a month and still renders PDFs in seven seconds, because a single api pod is the
   limit. The cheap experiment — three api replicas on the six-core node — has not been run yet;
   until it is, no node size can be recommended for fifty simultaneous hammering users.
4. **Both figures are hammering users.** A real invoicing customer issues a handful of documents an
   hour, not thirty a minute. Size against the `sent/min` column and your own expected volume.

## The asynchronous OCR, measured (`results/run4-ocr-async`)

Same node, same stages, image `sha256:e5f172e9…` (OCR moved to a background job, capped cluster-wide
at two at a time). The upload now answers `ocr: pending` and the extraction is polled, so the number
that matters is upload → extraction, not the upload call.

| Users | upload call | upload → extraction | scans | failures | node CPU peak | OCR pod RAM peak |
|---|---|---|---|---|---|---|
| 1 | 126 ms (was 3.8 s) | 4.1 s | 23 | 0 | 1.5 vCPU | 17 MiB |
| 2 | 185 ms | 4.1 s | 44 | 0 | 2.5 vCPU | 131 MiB |
| 10 | 126 ms | **31.0 s** (was 59.5 s, with 2 uploads timing out) | 81 | **0** | **4.8 vCPU** (was 6.0, saturated) | **156 MiB** (was 2.2 GiB) |
| 50 | 185 ms | 192.9 s | 93 | **0** | 5.6 vCPU | 3.1 GiB node total |

**At fifty users the instance stayed up** — the run that brought the node down before now drains a
queue instead: every scan was extracted, every one of the 545 invoices was sent, and Postgres never
restarted. The wait grows (three minutes at fifty hammering users) because two scans run at a time
by design; that is a queue, not a failure.

## One api pod versus three (`results/run5-3api`)

50 users, same six-core node, `--set api.replicaCount=3`:

| | 1 api replica | **3 api replicas** | 12-core node, 1 replica |
|---|---|---|---|
| p95 PDF | 10.2 s | **1.5 s** | 7.1 s |
| invoices sent in 5 min | 545 | **1 302** | 587 |
| node CPU peak | 5.7 / 6 vCPU | 5.8 / 6 vCPU | 7.9 / 12 vCPU |
| €/month | 65.92 | **65.92** | 115.19 |

**Three api replicas on the small node beat doubling the machine, for nothing.** With one replica the
api tier could not use the cores it had — it was capped at four concurrent renders; with three it
saturates the node and PDFs come back in a second and a half.

### Sizing, settled

- **Node: `BASIC2-A6C-12G`, 57.60 €/month** (6 vCPU, 12 GB). Peak memory across every pod stayed
  at 3.1–3.8 GiB, so 24 GB buys nothing; the cores are what matter. 8.32 €/month below today's
  candidate, 57.59 € below the twelve-core node.
- **Topology: 3 api replicas, 3 workers.** Anything less leaves the machine idle under load.
- Nothing smaller than six cores was measured.

## What could not be measured

- **Whether the OCR wait itself is acceptable**: at fifty hammering users a scan waits three
  minutes. Nothing here says what a real user will tolerate, or how many OCR pods would be needed —
  that is a product decision, and dedicated OCR machines behind a load balancer are the stated plan.
- **A memory limit on the OCR pod**: `ocr.resources` is still `{}`. The new cap keeps memory at
  156 MiB in practice, but nothing in the chart enforces it.
- **A second node / real replication**: every stage ran on a single node, as the production
  candidate does. Nothing here says what a second pool would add.
- **Real-user think time**: every virtual user hammers. The `sent/min` column is the honest axis for
  comparison; the virtual-user count is not.
- **The `latest` OCR image was used by digest** (`sha256:720481a4…`), not a release tag: it had
  just gained arm64 support the same day.
