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
| `NATS_REPLICAS` | `1` | Copies of every stream and bucket on a NATS cluster: `1`, `3` or `5`. Existing streams and buckets are moved to this count at boot; a refusal from the server is logged and leaves them as they are. |
| `NATS_ACK_WAIT_MS` | `60000` | How long a delivered job may go without a heartbeat before NATS hands it to another worker. At least `1000`. Applied to existing consumers at boot. |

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
- durable pull consumer `<queue>_workers`, explicit ack, `ack_wait` from `NATS_ACK_WAIT_MS` (a
  running job sends a heartbeat every third of it);
- job records in the key-value bucket `<prefix>_job_records`, repeat schedulers in
  `<prefix>_job_schedulers`, attempts due later than the next scheduler tick in `<prefix>_job_delays`.

Each stream and bucket has `NATS_REPLICAS` replicas.

The consumer backlog (`num_pending` plus `num_ack_pending`) is what an autoscaler reads; see the
KEDA note in the Kubernetes guide.

## Semantics

| BullMQ option | With `nats` |
| --- | --- |
| `attempts`, `backoff` (`fixed`, `exponential`) | Same formula as BullMQ; a retry is published before its record is written, so a failed write never loses it. |
| `delay` | Due within the next scheduler tick (5 s): published at once and held by the worker until due. Later: kept in `<prefix>_job_delays` and published by the scheduler when due, so it holds no slot of the global concurrency. |
| `jobId` | Idempotent: adding an existing id returns the existing job. An add whose message cannot be published is rolled back. |
| `removeOnComplete` / `removeOnFail` `true` | Record deleted when the job finishes. |
| `removeOnComplete` / `removeOnFail` number or `{ age, count }` | BullMQ's `KeepJobs`: a number keeps that many; `age` is in seconds. Applied per queue and terminal state by a retention pass every process runs about every minute. |
| Stalled jobs | A job redelivered while its record is still active on the same attempt counts one stall; past one stall (BullMQ's default `maxStalledCount`) it fails with `job stalled more than allowable limit`. |
| `repeat` (`pattern` with `tz`, `every`) | Stored as a scheduler; every process (api included) ticks every 5 s, creates the slot's job (its id is per slot, so only once) and then claims the slot with a compare-and-set, so repeats fire with zero workers. |
| `concurrency` on `@Processor` | Jobs run at once per worker process, pulled in one batch for the free slots. |
| `setGlobalConcurrency(n)` | Consumer `max_ack_pending = n` across all workers. |
| `job.remove()` | Deletes the record; a queued message for it is then dropped. |

Not covered with `nats`: job progress and logs (no-ops), `FlowProducer` (unused in Invoicerr),
request-scoped processors, and the first run of a new repeat is its next slot rather than
immediately. A job delayed past the next scheduler tick is not on the stream, so an autoscaler does
not count it until it is due.

The retention pass reads every record of the bucket, in every process; the metrics
`invoicerr_nats_job_records` and `invoicerr_nats_job_records_bytes` show the bucket size it found.

## Tests

- `src/lib/job-queue/__tests__/*.spec.ts` run in the normal backend unit suite.
- `nats-queue.nats.spec.ts` runs only with `NATS_INTEGRATION=1` and `NATS_URL`; the `nats-integration`
  CI job starts `nats -js` and runs it.
