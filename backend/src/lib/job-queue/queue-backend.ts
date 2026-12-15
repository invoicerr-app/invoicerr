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

/** What the NATS client authenticates with: a user and password, or a token. */
export type NatsCredentials = { user: string; pass: string } | { token: string };

export interface NatsSettings {
  servers: string[];
  /** Kept out of `servers`: the client reads `user:pass@host` as a host and fails to connect. */
  credentials?: NatsCredentials;
  prefix: string;
  replicas: number;
  ackWaitMs: number;
}

export const DEFAULT_NATS_ACK_WAIT_MS = 60_000;

const NATS_REPLICA_CHOICES = [1, 3, 5];

/**
 * `NATS_URL` (comma separated for a cluster, credentials allowed in each entry), `NATS_USER` and
 * `NATS_PASSWORD` or `NATS_TOKEN` (preferred over the URL's), `NATS_QUEUE_PREFIX` (the namespace of
 * every stream and bucket), `NATS_REPLICAS` (1, 3 or 5 copies of each stream and bucket on a cluster) and
 * `NATS_ACK_WAIT_MS` (how long a delivered job may go without a heartbeat before NATS redelivers
 * it).
 */
export function readNatsSettings(env: NodeJS.ProcessEnv = process.env): NatsSettings {
  const fromUrl = splitNatsUrl(env.NATS_URL ?? 'nats://localhost:4222');
  const credentials = readNatsCredentials(env) ?? fromUrl.credentials();
  const rawPrefix = env.NATS_QUEUE_PREFIX?.trim() || 'invoicerr';
  if (!/^[A-Za-z0-9_-]+$/.test(rawPrefix)) {
    throw new Error(`NATS_QUEUE_PREFIX="${rawPrefix}" may only contain letters, digits, "_" and "-".`);
  }
  return {
    servers: fromUrl.servers,
    ...(credentials && { credentials }),
    prefix: rawPrefix,
    replicas: readReplicas(env.NATS_REPLICAS),
    ackWaitMs: readAckWaitMs(env.NATS_ACK_WAIT_MS),
  };
}

function readReplicas(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return 1;
  const replicas = Number(value);
  if (!NATS_REPLICA_CHOICES.includes(replicas)) {
    throw new Error(`NATS_REPLICAS="${raw}" must be 1, 3 or 5.`);
  }
  return replicas;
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

/**
 * Takes the credentials out of every `NATS_URL` entry. Errors name the entry by its position, never
 * by its content, so a password cannot reach a log. `credentials()` throws only when it is needed,
 * so the dedicated variables can settle entries that disagree.
 */
function splitNatsUrl(raw: string): { servers: string[]; credentials: () => NatsCredentials | undefined } {
  const servers: string[] = [];
  const found: NatsCredentials[] = [];
  const entries = raw.split(',').map((entry) => entry.trim());
  for (const [index, entry] of entries.entries()) {
    if (!entry) continue;
    const parsed = splitNatsUrlEntry(entry, index);
    servers.push(parsed.server);
    if (parsed.credentials) found.push(parsed.credentials);
  }
  const credentials = () => {
    const [first, ...others] = found;
    if (others.some((other) => JSON.stringify(other) !== JSON.stringify(first))) {
      throw new Error(
        'NATS_URL entries carry different credentials: set NATS_USER and NATS_PASSWORD, or NATS_TOKEN.',
      );
    }
    return first;
  };
  return { servers, credentials };
}

/** Splits one non-empty `NATS_URL` entry into its server and its credentials, if it carries any. */
function splitNatsUrlEntry(entry: string, index: number): { server: string; credentials?: NatsCredentials } {
  if (!entry.includes('@')) return { server: entry };
  const hasScheme = entry.includes('://');
  let url: URL;
  let user: string;
  let pass: string;
  try {
    url = new URL(hasScheme ? entry : `nats://${entry}`);
    user = decodeURIComponent(url.username);
    pass = decodeURIComponent(url.password);
  } catch {
    throw new Error(`NATS_URL entry ${index + 1} is not a valid URL.`);
  }
  if (!url.host) throw new Error(`NATS_URL entry ${index + 1} has no host.`);
  const server = hasScheme ? `${url.protocol}//${url.host}` : url.host;
  if (pass) return { server, credentials: { user, pass } };
  if (user) return { server, credentials: { token: user } };
  return { server };
}

function readNatsCredentials(env: NodeJS.ProcessEnv): NatsCredentials | undefined {
  const user = env.NATS_USER || undefined;
  const pass = env.NATS_PASSWORD || undefined;
  const token = env.NATS_TOKEN || undefined;
  if (token && (user || pass)) {
    throw new Error('Set NATS_USER and NATS_PASSWORD, or NATS_TOKEN, not both.');
  }
  if (pass && !user) throw new Error('NATS_PASSWORD is set without NATS_USER.');
  if (token) return { token };
  if (user) return { user, pass: pass ?? '' };
  return undefined;
}
