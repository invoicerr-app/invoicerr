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
}

/** `NATS_URL` (comma separated for a cluster) and `NATS_QUEUE_PREFIX`, the namespace of every stream and bucket. */
export function readNatsSettings(env: NodeJS.ProcessEnv = process.env): NatsSettings {
  const servers = (env.NATS_URL ?? 'nats://localhost:4222')
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean);
  const rawPrefix = env.NATS_QUEUE_PREFIX?.trim() || 'invoicerr';
  if (!/^[A-Za-z0-9_-]+$/.test(rawPrefix)) {
    throw new Error(`NATS_QUEUE_PREFIX="${rawPrefix}" may only contain letters, digits, "_" and "-".`);
  }
  return { servers, prefix: rawPrefix };
}
