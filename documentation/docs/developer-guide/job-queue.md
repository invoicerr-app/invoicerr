---
sidebar_position: 20
---

# Job queue: BullMQ or NATS JetStream

Background jobs (document actions, received-invoice OCR, webhook deliveries, backups, billing
lifecycle, company transfer expiry) go through one abstraction in `backend/src/lib/job-queue`.
`JOB_QUEUE_BACKEND` picks the broker at boot:

| Variable | Default | Meaning |
| --- | --- | --- |
| `JOB_QUEUE_BACKEND` | `bullmq` | `bullmq` keeps today's behaviour on Redis. `nats` uses NATS JetStream. Any other value logs a warning and falls back to `bullmq`. |
| `NATS_URL` | `nats://localhost:4222` | NATS server(s), comma separated, JetStream enabled. Credentials may go in the URL. |
| `NATS_QUEUE_PREFIX` | `invoicerr` | Namespace of the streams and buckets. Letters, digits, `_` and `-`. |

Redis stays required with both backends: the CGU lock, the conformity sweep lock, rate limiting and
caches do not move.

## Writing a queue

Modules import `JobQueueModule` instead of `BullModule`:

```ts
imports: [JobQueueModule.forRoot(MY_CONFIG_KEY), JobQueueModule.registerQueue({ name: Q_MINE, configKey: MY_CONFIG_KEY })],
exports: [JobQueueModule.exported()],
```

Processors keep `@Processor`, `WorkerHost`, `@OnWorkerEvent` and `@InjectQueue` from
`@nestjs/bullmq`. With `nats`, the injected queue is a `NatsQueue` exposing the subset Invoicerr uses
(`add`, `getJob`, `getJobSchedulers`, `removeJobScheduler`, `setGlobalConcurrency`), and processors
are discovered from the same decorator metadata.

## What `nats` creates

Per queue `<queue>` (characters outside `[A-Za-z0-9_-]` become `_`):

- stream `<prefix>_jobs_<queue>`, work-queue retention, subject `<prefix>.jobs.<queue>`;
- durable pull consumer `<queue>_workers`, explicit ack, `ack_wait` 60 s (a running job sends a
  heartbeat every 20 s);
- job records in the key-value bucket `<prefix>_job_records`, repeat schedulers in
  `<prefix>_job_schedulers`.

The consumer backlog (`num_pending` plus `num_ack_pending`) is what an autoscaler reads; see the
KEDA note in the Kubernetes guide.

## Semantics

| BullMQ option | With `nats` |
| --- | --- |
| `attempts`, `backoff` (`fixed`, `exponential`) | Same formula as BullMQ; a retry is re-published with its due time. |
| `delay` | The message is redelivered until due (at most one hour per wait). |
| `jobId` | Idempotent: adding an existing id returns the existing job. |
| `removeOnComplete` / `removeOnFail` `true` | Record deleted. |
| `repeat` (`pattern` with `tz`, `every`) | Stored as a scheduler; every process (api included) ticks every 5 s and one of them claims each slot with a compare-and-set, so repeats fire with zero workers. |
| `concurrency` on `@Processor` | Number of parallel pulls per worker process. |
| `setGlobalConcurrency(n)` | Consumer `max_ack_pending = n` across all workers. |
| `job.remove()` | Deletes the record; a queued message for it is then dropped. |

Not covered with `nats`: numeric or object `removeOnComplete`/`removeOnFail` retention (records are
kept), job progress and logs (no-ops), `FlowProducer` (unused in Invoicerr), request-scoped
processors, and the first run of a new repeat is its next slot rather than immediately. Delayed jobs
count as pending for an autoscaler.

## Tests

- `src/lib/job-queue/__tests__/*.spec.ts` run in the normal backend unit suite.
- `nats-queue.nats.spec.ts` runs only with `NATS_INTEGRATION=1` and `NATS_URL`; the `nats-integration`
  CI job starts `nats -js` and runs it.
