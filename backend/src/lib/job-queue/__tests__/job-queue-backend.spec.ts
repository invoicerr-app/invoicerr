import { BullModule, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';

import { JobQueueModule } from '../job-queue.module';
import { decodeSchedulerKey, jobKey, schedulerKey, streamName, subjectName } from '../nats/nats-names';
import { NatsJobQueueCoreModule, NatsJobQueueModule } from '../nats/nats-queue.module';
import { backoffDelayMs, currentSlot, nextSlot } from '../nats/nats-timing';
import { ON_WORKER_EVENT_METADATA, PROCESSOR_METADATA, WORKER_METADATA } from '../nats/nats-worker-explorer';
import { readJobQueueBackend, readNatsSettings } from '../queue-backend';

describe('readJobQueueBackend', () => {
  it('defaults to bullmq', () => {
    expect(readJobQueueBackend({})).toBe('bullmq');
    expect(readJobQueueBackend({ JOB_QUEUE_BACKEND: '' })).toBe('bullmq');
  });

  it('accepts nats and bullmq, case-insensitively', () => {
    expect(readJobQueueBackend({ JOB_QUEUE_BACKEND: 'NATS' })).toBe('nats');
    expect(readJobQueueBackend({ JOB_QUEUE_BACKEND: ' bullmq ' })).toBe('bullmq');
  });

  it('falls back to bullmq on an unknown value', () => {
    expect(readJobQueueBackend({ JOB_QUEUE_BACKEND: 'kafka' })).toBe('bullmq');
  });
});

describe('readNatsSettings', () => {
  it('splits a server list and defaults the prefix', () => {
    expect(readNatsSettings({ NATS_URL: 'nats://a:4222, nats://b:4222' })).toEqual({
      servers: ['nats://a:4222', 'nats://b:4222'],
      prefix: 'invoicerr',
      replicas: 1,
      ackWaitMs: 60_000,
    });
  });

  it('reads NATS_REPLICAS as 1, 3 or 5', () => {
    expect(readNatsSettings({ NATS_REPLICAS: '3' }).replicas).toBe(3);
    expect(readNatsSettings({ NATS_REPLICAS: ' 5 ' }).replicas).toBe(5);
    expect(() => readNatsSettings({ NATS_REPLICAS: '2' })).toThrow(/NATS_REPLICAS/);
    expect(() => readNatsSettings({ NATS_REPLICAS: 'three' })).toThrow(/NATS_REPLICAS/);
  });

  it('reads NATS_ACK_WAIT_MS as a whole number of milliseconds, at least one second', () => {
    expect(readNatsSettings({ NATS_ACK_WAIT_MS: '300000' }).ackWaitMs).toBe(300_000);
    expect(() => readNatsSettings({ NATS_ACK_WAIT_MS: '500' })).toThrow(/NATS_ACK_WAIT_MS/);
    expect(() => readNatsSettings({ NATS_ACK_WAIT_MS: '1.5e3x' })).toThrow(/NATS_ACK_WAIT_MS/);
  });

  it('refuses a prefix that is not a valid stream token', () => {
    expect(() => readNatsSettings({ NATS_QUEUE_PREFIX: 'a.b' })).toThrow(/NATS_QUEUE_PREFIX/);
  });
});

describe('readNatsSettings credentials', () => {
  it('leaves a URL without credentials as it is', () => {
    const settings = readNatsSettings({ NATS_URL: 'nats://nats:4222' });
    expect(settings.servers).toEqual(['nats://nats:4222']);
    expect(settings.credentials).toBeUndefined();
  });

  it('moves user and password out of the URL', () => {
    const settings = readNatsSettings({ NATS_URL: 'nats://fake-user:fake-pass@nats:4222' });
    expect(settings.servers).toEqual(['nats://nats:4222']);
    expect(settings.credentials).toEqual({ user: 'fake-user', pass: 'fake-pass' });
  });

  it('reads a user without a password as a token', () => {
    const settings = readNatsSettings({ NATS_URL: 'nats://fake-token@nats:4222' });
    expect(settings.servers).toEqual(['nats://nats:4222']);
    expect(settings.credentials).toEqual({ token: 'fake-token' });
  });

  it('decodes percent-encoded characters', () => {
    const settings = readNatsSettings({ NATS_URL: 'nats://fake%40user:p%3Ass%40w%2Frd@nats:4222' });
    expect(settings.servers).toEqual(['nats://nats:4222']);
    expect(settings.credentials).toEqual({ user: 'fake@user', pass: 'p:ss@w/rd' });
  });

  it('strips every server of a cluster, with or without a scheme', () => {
    const settings = readNatsSettings({
      NATS_URL: 'nats://fake-user:fake-pass@a:4222, b:4222, fake-user:fake-pass@c:4222',
    });
    expect(settings.servers).toEqual(['nats://a:4222', 'b:4222', 'c:4222']);
    expect(settings.credentials).toEqual({ user: 'fake-user', pass: 'fake-pass' });
  });

  it('refuses servers carrying different credentials, without echoing them', () => {
    const url = 'nats://u1:fake-pass-1@a:4222,nats://u2:fake-pass-2@b:4222';
    const read = () => readNatsSettings({ NATS_URL: url });
    expect(read).toThrow(/NATS_URL/);
    expect(read).not.toThrow(/fake-pass/);
  });

  it('refuses an unreadable URL without echoing it', () => {
    const read = () => readNatsSettings({ NATS_URL: 'nats://fake-user:fake-pass@[nats:4222' });
    expect(read).toThrow(/NATS_URL/);
    expect(read).not.toThrow(/fake-pass/);
  });

  it('prefers NATS_USER and NATS_PASSWORD over the URL', () => {
    const settings = readNatsSettings({
      NATS_URL: 'nats://url-user:url-pass@nats:4222',
      NATS_USER: 'env-user',
      NATS_PASSWORD: 'env-pass',
    });
    expect(settings.servers).toEqual(['nats://nats:4222']);
    expect(settings.credentials).toEqual({ user: 'env-user', pass: 'env-pass' });
  });

  it('prefers NATS_TOKEN over the URL', () => {
    const settings = readNatsSettings({
      NATS_URL: 'nats://url-user:url-pass@nats:4222',
      NATS_TOKEN: 'env-token',
    });
    expect(settings.servers).toEqual(['nats://nats:4222']);
    expect(settings.credentials).toEqual({ token: 'env-token' });
  });

  it('refuses a password without a user, or a user and a token together', () => {
    expect(() => readNatsSettings({ NATS_PASSWORD: 'fake-pass' })).toThrow(/NATS_USER/);
    const both = { NATS_USER: 'u', NATS_PASSWORD: 'p', NATS_TOKEN: 't' };
    expect(() => readNatsSettings(both)).toThrow(/NATS_TOKEN/);
  });
});

describe('JobQueueModule', () => {
  const previous = process.env.JOB_QUEUE_BACKEND;
  afterEach(() => {
    if (previous === undefined) delete process.env.JOB_QUEUE_BACKEND;
    else process.env.JOB_QUEUE_BACKEND = previous;
  });

  it('returns the BullModule registrations by default', () => {
    delete process.env.JOB_QUEUE_BACKEND;
    expect((JobQueueModule.forRoot('key') as { module: unknown }).module).toBe(BullModule);
    expect(JobQueueModule.registerQueue({ name: 'q' }).module).toBe(BullModule);
    expect(JobQueueModule.exported()).toBe(BullModule);
  });

  it('returns the NATS modules under JOB_QUEUE_BACKEND=nats', () => {
    process.env.JOB_QUEUE_BACKEND = 'nats';
    expect(JobQueueModule.forRoot('key')).toBe(NatsJobQueueCoreModule);
    const registered = JobQueueModule.registerQueue({ name: 'q' });
    expect(registered.module).toBe(NatsJobQueueModule);
    expect(registered.providers).toEqual([expect.objectContaining({ provide: 'BullQueue_q' })]);
    expect(JobQueueModule.exported()).toBe(NatsJobQueueModule);
  });
});

describe('BullMQ metadata the NATS explorer reads', () => {
  @Processor('pinned', { concurrency: 3 })
  class PinnedProcessor extends WorkerHost {
    async process(): Promise<void> {}

    @OnWorkerEvent('failed')
    onFailed(): void {}
  }

  it('matches the keys @Processor() and @OnWorkerEvent() write', () => {
    expect(Reflect.getMetadata(PROCESSOR_METADATA, PinnedProcessor)).toEqual({ name: 'pinned' });
    expect(Reflect.getMetadata(WORKER_METADATA, PinnedProcessor)).toEqual({ concurrency: 3 });
    expect(Reflect.getMetadata(ON_WORKER_EVENT_METADATA, PinnedProcessor.prototype.onFailed)).toEqual({
      eventName: 'failed',
    });
  });
});

describe('backoffDelayMs', () => {
  it('follows BullMQ: fixed waits the delay, exponential doubles from the first retry', () => {
    expect(backoffDelayMs(undefined, 1)).toBe(0);
    expect(backoffDelayMs(500, 3)).toBe(500);
    expect(backoffDelayMs({ type: 'fixed', delay: 700 }, 2)).toBe(700);
    expect(backoffDelayMs({ type: 'exponential', delay: 2000 }, 1)).toBe(2000);
    expect(backoffDelayMs({ type: 'exponential', delay: 2000 }, 2)).toBe(4000);
    expect(backoffDelayMs({ type: 'exponential', delay: 2000 }, 3)).toBe(8000);
  });
});

describe('repeat slots', () => {
  it('aligns an "every" repeat on its boundaries', () => {
    expect(currentSlot({ every: 60_000 }, 125_000)).toBe(120_000);
    expect(nextSlot({ every: 60_000 }, 120_000)).toBe(180_000);
  });

  it('finds the last and next firing of a cron pattern in its zone', () => {
    const now = Date.UTC(2026, 11, 14, 3, 30);
    expect(currentSlot({ pattern: '0 3 * * *', tz: 'UTC' }, now)).toBe(Date.UTC(2026, 11, 14, 3, 0));
    expect(nextSlot({ pattern: '0 3 * * *', tz: 'UTC' }, Date.UTC(2026, 11, 14, 3, 0))).toBe(
      Date.UTC(2026, 11, 15, 3, 0),
    );
  });

  it('counts a firing exactly at now as the current slot', () => {
    const now = Date.UTC(2026, 11, 14, 3, 0);
    expect(currentSlot({ pattern: '0 3 * * *', tz: 'UTC' }, now)).toBe(now);
  });

  it('ignores milliseconds on either side of a firing', () => {
    const firing = Date.UTC(2026, 11, 14, 3, 0);
    const repeat = { pattern: '0 3 * * *', tz: 'UTC' };
    expect(currentSlot(repeat, firing + 500)).toBe(firing);
    expect(currentSlot(repeat, firing - 1)).toBe(Date.UTC(2026, 11, 13, 3, 0));
    expect(nextSlot(repeat, firing - 500)).toBe(firing);
  });

  it('reads a pattern in the process zone when no zone is given', () => {
    const now = new Date(2026, 11, 14, 3, 30).getTime();
    expect(currentSlot({ pattern: '0 3 * * *' }, now)).toBe(new Date(2026, 11, 14, 3, 0).getTime());
    expect(nextSlot({ pattern: '0 3 * * *', tz: null }, now)).toBe(new Date(2026, 11, 15, 3, 0).getTime());
  });

  it('keeps the wall-clock hour across a daylight saving change', () => {
    const repeat = { pattern: '0 9 * * *', tz: 'Europe/Paris' };
    const before = Date.UTC(2026, 2, 28, 8, 0);
    const after = Date.UTC(2026, 2, 29, 7, 0);
    expect(nextSlot(repeat, before)).toBe(after);
    expect(currentSlot(repeat, after - 1)).toBe(before);
  });
});

describe('NATS names', () => {
  it('reduces queue names to stream and subject tokens', () => {
    expect(streamName('invoicerr', 'document:action')).toBe('invoicerr_jobs_document_action');
    expect(subjectName('invoicerr', 'webhook.delivery')).toBe('invoicerr.jobs.webhook_delivery');
  });

  it('round-trips any job id through a KV-safe key', () => {
    const key = jobKey('q', 'schedule:occurrence/42');
    expect(key).toMatch(/^q\.[A-Za-z0-9_-]+$/);
    expect(decodeSchedulerKey(schedulerKey('q', 'sweep:id::60000'))).toBe('sweep:id::60000');
  });
});
