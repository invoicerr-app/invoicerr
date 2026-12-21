/**
 * Names of the JetStream objects behind one logical queue. Stream, consumer and subject tokens
 * accept a narrower alphabet than BullMQ queue names, so the queue name is reduced to it; KV keys
 * carry job ids as base64url so any BullMQ-style id (colons included) round-trips.
 */
export function safeToken(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function streamName(prefix: string, queue: string): string {
  return `${prefix}_jobs_${safeToken(queue)}`;
}

export function subjectName(prefix: string, queue: string): string {
  return `${prefix}.jobs.${safeToken(queue)}`;
}

export function consumerName(queue: string): string {
  return `${safeToken(queue)}_workers`;
}

export function jobsBucketName(prefix: string): string {
  return `${prefix}_job_records`;
}

export function schedulersBucketName(prefix: string): string {
  return `${prefix}_job_schedulers`;
}

export function delaysBucketName(prefix: string): string {
  return `${prefix}_job_delays`;
}

function encode(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function decode(value: string): string {
  return Buffer.from(value, 'base64url').toString('utf8');
}

export function jobKey(queue: string, jobId: string): string {
  return `${safeToken(queue)}.${encode(jobId)}`;
}

export function schedulerKey(queue: string, key: string): string {
  return `${safeToken(queue)}.${encode(key)}`;
}

export function schedulerKeyFilter(queue: string): string {
  return `${safeToken(queue)}.>`;
}

export function decodeSchedulerKey(kvKey: string): string {
  return decode(kvKey.slice(kvKey.indexOf('.') + 1));
}

/** One key per attempt, so a retry never overwrites the pending entry of the attempt before it. */
export function delayKey(queue: string, jobId: string, incarnation: number, attemptsMade: number): string {
  return `${safeToken(queue)}.${encode(jobId)}.${incarnation}.${attemptsMade}`;
}
