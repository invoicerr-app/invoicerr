import { Logger } from '@nestjs/common';

/**
 * Which broker carries the background jobs: `bullmq` (Redis, the default) or `nats` (NATS
 * JetStream). Read once per call from `JOB_QUEUE_BACKEND`; Redis stays required either way for the
 * locks, caches and rate limits that are not jobs.
 */
export type JobQueueBackend = 'bullmq' | 'nats';

export const DEFAULT_JOB_QUEUE_BACKEND: JobQueueBackend = 'bullmq';

const logger = new Logger('JobQueueBackend');

export function readJobQueueBackend(env: NodeJS.ProcessEnv = process.env): JobQueueBackend {
  const raw = env.JOB_QUEUE_BACKEND?.trim().toLowerCase();
  if (!raw) return DEFAULT_JOB_QUEUE_BACKEND;
  if (raw === 'bullmq' || raw === 'nats') return raw;
  logger.warn(`JOB_QUEUE_BACKEND="${env.JOB_QUEUE_BACKEND}" is not "bullmq" or "nats", using "bullmq".`);
  return DEFAULT_JOB_QUEUE_BACKEND;
}

export interface NatsSettings {
  servers: string[];
  prefix: string;
  ackWaitMs: number;
}

export const DEFAULT_NATS_ACK_WAIT_MS = 60_000;

/**
 * `NATS_URL` (comma separated for a cluster), `NATS_QUEUE_PREFIX` (the namespace of every stream and
 * bucket) and `NATS_ACK_WAIT_MS` (how long a delivered job may go without a heartbeat before NATS
 * redelivers it).
 */
export function readNatsSettings(env: NodeJS.ProcessEnv = process.env): NatsSettings {
  const servers = (env.NATS_URL ?? 'nats://localhost:4222')
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean);
  const rawPrefix = env.NATS_QUEUE_PREFIX?.trim() || 'invoicerr';
  if (!/^[A-Za-z0-9_-]+$/.test(rawPrefix)) {
    throw new Error(`NATS_QUEUE_PREFIX="${rawPrefix}" may only contain letters, digits, "_" and "-".`);
  }
  return {
    servers,
    prefix: rawPrefix,
    ackWaitMs: readAckWaitMs(env.NATS_ACK_WAIT_MS),
  };
}

function readAckWaitMs(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return DEFAULT_NATS_ACK_WAIT_MS;
  const ackWaitMs = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(ackWaitMs) || ackWaitMs < 1_000) {
    throw new Error(`NATS_ACK_WAIT_MS="${raw}" must be a whole number of milliseconds, at least 1000.`);
  }
  return ackWaitMs;
}
