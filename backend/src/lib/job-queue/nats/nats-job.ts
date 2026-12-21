import type { BackoffOption } from './nats-timing';

export type NatsJobState = 'waiting' | 'delayed' | 'active' | 'completed' | 'failed';

export interface NatsJobOptions {
  jobId?: string;
  attempts?: number;
  backoff?: BackoffOption;
  delay?: number;
  removeOnComplete?: boolean | number | KeepJobs;
  removeOnFail?: boolean | number | KeepJobs;
}

/** BullMQ's `KeepJobs`: keep finished jobs younger than `age` seconds, and at most `count` of them. */
export interface KeepJobs {
  age?: number;
  count?: number;
  limit?: number;
}

/** What the job-records bucket stores for one job: the BullMQ fields the processors read, plus its state. */
export interface NatsJobRecord {
  id: string;
  name: string;
  data: unknown;
  opts: NatsJobOptions;
  state: NatsJobState;
  attemptsMade: number;
  timestamp: number;
  processedOn?: number;
  finishedOn?: number;
  failedReason?: string;
  returnvalue?: unknown;
  /** Times the job was found still active when its message came back, like BullMQ's stalled counter. */
  stalledCount?: number;
}

export interface NatsJobStore {
  readonly name: string;
  readRecord(jobId: string): Promise<NatsJobRecord | undefined>;
  deleteRecord(jobId: string): Promise<void>;
}

/**
 * The slice of BullMQ's `Job` the processors, dispatchers and `clearTerminalJob` use, backed by a
 * record in the job-records bucket. Removing a job that has not run yet cancels it, as in BullMQ:
 * the worker drops a message whose record is gone.
 */
export class NatsJob<Data = unknown> {
  readonly id: string;
  readonly name: string;
  readonly data: Data;
  readonly opts: NatsJobOptions;
  readonly timestamp: number;
  readonly queueName: string;
  attemptsMade: number;
  processedOn?: number;
  finishedOn?: number;
  failedReason?: string;
  returnvalue?: unknown;

  constructor(
    private readonly store: NatsJobStore,
    record: NatsJobRecord,
  ) {
    this.id = record.id;
    this.name = record.name;
    this.data = record.data as Data;
    this.opts = record.opts;
    this.timestamp = record.timestamp;
    this.queueName = store.name;
    this.attemptsMade = record.attemptsMade;
    this.processedOn = record.processedOn;
    this.finishedOn = record.finishedOn;
    this.failedReason = record.failedReason;
    this.returnvalue = record.returnvalue;
  }

  async getState(): Promise<NatsJobState | 'unknown'> {
    const record = await this.store.readRecord(this.id);
    return record?.state ?? 'unknown';
  }

  async remove(): Promise<void> {
    await this.store.deleteRecord(this.id);
  }

  async updateProgress(_progress: unknown): Promise<void> {
    // Intentionally a no-op: the NATS store keeps no progress, only the BullMQ-shaped signature.
  }

  async log(_row: string): Promise<number> {
    return 0;
  }
}

export function shouldRemove(option: NatsJobOptions['removeOnComplete']): boolean {
  return option === true;
}

/**
 * What the retention pass keeps under a `removeOnComplete` or `removeOnFail` option: `true` keeps
 * none, a number keeps that many, a `KeepJobs` keeps by age and count, `false` or nothing keeps all.
 */
export function keepPolicy(option: NatsJobOptions['removeOnComplete']): KeepJobs | undefined {
  if (option === true) return { count: 0 };
  if (typeof option === 'number') return { count: option };
  if (option && typeof option === 'object') return option;
  return undefined;
}
