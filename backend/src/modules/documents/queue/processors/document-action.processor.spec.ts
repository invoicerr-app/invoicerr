import { vi, type Mock } from 'vitest';

import { ForbiddenException, Logger } from '@nestjs/common';

import { DocumentsService } from '../../documents.service';
import { DOCUMENT_REPORT_JOB_NAME, ReportJobData } from '../../reporting/report-job';
import { ReportingRunner } from '../../reporting/reporting-runner';
import { DocumentScheduleSweepRunner } from '../../schedules/schedule-sweep-runner';
import { SCHEDULE_OCCURRENCE_JOB_NAME, SCHEDULE_SWEEP_JOB_NAME } from '../../schedules/schedule-sweep';
import { UncertainDepositError } from '../../transports/submission-failure';
import * as markSendFailedModule from '../mark-send-failed';
import { DocumentActionJobData } from '../queue.constants';
import { DocumentActionProcessor } from './document-action.processor';

vi.mock('../mark-send-failed');

/**
 * THE MUTATION TARGET #1: "the worker skips the country-policy gate" — a processor that resolved the
 * `ActionRegistry` handler directly (or any other shortcut around `DocumentsService.runAction`) would
 * make an action forbidden by the country policy run ANYWAY in the worker, even though the API would
 * have refused it with a 403. This spec proves `process()` has NO OTHER WAY to run an action than
 * `runAction` — a fake `DocumentsService` whose `runAction` throws `ForbiddenException` (exactly what
 * a real country-policy refusal looks like — documents.service.ts) makes the job fail, precisely as
 * it must; a mutated processor calling the registry directly would instead swallow or bypass that
 * refusal, and this test would go from red-on-mutation to green.
 */
function fakeJob(data: DocumentActionJobData, overrides: { attemptsMade?: number; attempts?: number } = {}) {
  return {
    id: 'job-1',
    data,
    attemptsMade: overrides.attemptsMade ?? 1,
    opts: { attempts: overrides.attempts ?? 3 },
  } as unknown as import('bullmq').Job<DocumentActionJobData>;
}

const JOB_DATA: DocumentActionJobData = {
  companyId: 'company-1',
  typeId: 'quote',
  documentId: 'doc-1',
  actionId: 'send',
  payload: { data: { client: 'client-1' }, params: { recipient: 'a@b.com' } },
};

describe('DocumentActionProcessor', () => {
  afterEach(() => vi.resetAllMocks());

  describe('process()', () => {
    it('runs the job through DocumentsService.runAction — the SAME entry point the HTTP controller uses, all four gates included', async () => {
      const runAction = vi.fn().mockResolvedValue({ changed: true, document: undefined });
      const documentsService = { runAction } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);

      await processor.process(fakeJob(JOB_DATA));

      expect(runAction).toHaveBeenCalledWith(
        'company-1',
        'quote',
        'send',
        { documentId: 'doc-1', data: { client: 'client-1' }, params: { recipient: 'a@b.com' } },
        undefined,
        true, // isQueuedReplay — see documents.service.ts#runAction's own header
      );
    });

    it('a country-policy-forbidden action (ForbiddenException from runAction) fails the job attempt — never silently succeeds', async () => {
      const runAction = vi.fn().mockRejectedValue(new ForbiddenException('forbidden for this country'));
      const documentsService = { runAction } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);

      await expect(processor.process(fakeJob(JOB_DATA))).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('returns exactly what runAction returned — no extra transformation of the result', async () => {
      const actionResult = { changed: true, document: { id: 'doc-1', typeId: 'quote', status: 'sent' } };
      const runAction = vi.fn().mockResolvedValue(actionResult);
      const documentsService = { runAction } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);

      await expect(processor.process(fakeJob(JOB_DATA))).resolves.toBe(actionResult);
    });
  });

  describe('process() — schedule job names', () => {
    it('a job named after the sweep runs DocumentScheduleSweepRunner.runSweep, never runAction', async () => {
      const runAction = vi.fn();
      const documentsService = { runAction } as unknown as DocumentsService;
      const runSweep = vi.fn().mockResolvedValue({ due: 2, enqueued: 2 });
      const sweepRunner = { runSweep, runOccurrence: vi.fn() } as unknown as DocumentScheduleSweepRunner;
      const processor = new DocumentActionProcessor(documentsService, sweepRunner);
      const job = {
        id: 'sweep-1',
        name: SCHEDULE_SWEEP_JOB_NAME,
        data: {},
      } as unknown as import('bullmq').Job;

      const result = await processor.process(job);

      expect(result).toEqual({ due: 2, enqueued: 2 });
      expect(runSweep).toHaveBeenCalledTimes(1);
      expect(runAction).not.toHaveBeenCalled();
    });

    it('a job named after an occurrence runs DocumentScheduleSweepRunner.runOccurrence with its own data, never runAction directly', async () => {
      const runAction = vi.fn();
      const documentsService = { runAction } as unknown as DocumentsService;
      const runOccurrence = vi.fn().mockResolvedValue({ changed: true, document: undefined });
      const sweepRunner = { runSweep: vi.fn(), runOccurrence } as unknown as DocumentScheduleSweepRunner;
      const processor = new DocumentActionProcessor(documentsService, sweepRunner);
      const occurrenceData = {
        scheduleId: 'sched-1',
        companyId: 'company-1',
        typeId: 'invoice',
        documentId: 'doc-1',
        actionId: 'duplicate',
        occurrenceAt: '2026-08-31T00:00:00.000Z',
        payload: { data: {}, params: { occurrenceDate: '2026-08-31T00:00:00.000Z' } },
      };
      const job = {
        id: 'occ-1',
        name: SCHEDULE_OCCURRENCE_JOB_NAME,
        data: occurrenceData,
      } as unknown as import('bullmq').Job;

      await processor.process(job);

      expect(runOccurrence).toHaveBeenCalledWith(occurrenceData);
      expect(runAction).not.toHaveBeenCalled();
    });

    it('throws a named error for a schedule job when no sweepRunner was wired — never silently no-ops', async () => {
      const documentsService = { runAction: vi.fn() } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService); // no sweepRunner, like every pre-existing spec here
      const job = {
        id: 'sweep-1',
        name: SCHEDULE_SWEEP_JOB_NAME,
        data: {},
      } as unknown as import('bullmq').Job;

      await expect(processor.process(job)).rejects.toThrow(/DocumentScheduleSweepRunner/);
    });
  });

  describe('process() — declarative report job name', () => {
    const REPORT_DATA: ReportJobData = {
      companyId: 'company-1',
      documentId: 'doc-1',
      typeId: 'invoice',
      providerId: 'nav',
    };

    it('a job named after a report runs ReportingRunner.runReport, never runAction', async () => {
      const runAction = vi.fn();
      const documentsService = { runAction } as unknown as DocumentsService;
      const runReport = vi.fn().mockResolvedValue({ journaled: 1 });
      const reportingRunner = { runReport, recordTerminalFailure: vi.fn() } as unknown as ReportingRunner;
      const processor = new DocumentActionProcessor(documentsService, undefined, undefined, reportingRunner);
      const job = {
        id: 'report-1',
        name: DOCUMENT_REPORT_JOB_NAME,
        data: REPORT_DATA,
      } as unknown as import('bullmq').Job;

      const result = await processor.process(job);

      expect(result).toEqual({ journaled: 1 });
      expect(runReport).toHaveBeenCalledWith(REPORT_DATA);
      expect(runAction).not.toHaveBeenCalled();
    });

    it('a genuine declaration failure PROPAGATES out of process() — BullMQ must see this attempt as failed', async () => {
      const documentsService = { runAction: vi.fn() } as unknown as DocumentsService;
      const runReport = vi.fn().mockRejectedValue(new Error('NAV HTTP 500'));
      const reportingRunner = { runReport, recordTerminalFailure: vi.fn() } as unknown as ReportingRunner;
      const processor = new DocumentActionProcessor(documentsService, undefined, undefined, reportingRunner);
      const job = {
        id: 'report-1',
        name: DOCUMENT_REPORT_JOB_NAME,
        data: REPORT_DATA,
      } as unknown as import('bullmq').Job;

      await expect(processor.process(job)).rejects.toThrow('NAV HTTP 500');
    });

    it('throws a named error for a report job when no reportingRunner was wired — never silently no-ops', async () => {
      const documentsService = { runAction: vi.fn() } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService); // no reportingRunner, like every pre-existing spec here
      const job = {
        id: 'report-1',
        name: DOCUMENT_REPORT_JOB_NAME,
        data: REPORT_DATA,
      } as unknown as import('bullmq').Job;

      await expect(processor.process(job)).rejects.toThrow(/ReportingRunner/);
    });
  });

  describe('onFailed()', () => {
    it('does NOT mark "send_failed" while more retries remain (attemptsMade < attempts)', async () => {
      const documentsService = { runAction: vi.fn(), getType: vi.fn() } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);
      const job = fakeJob(JOB_DATA, { attemptsMade: 1, attempts: 3 });

      await processor.onFailed(job, new Error('transient SMTP hiccup'));

      expect(markSendFailedModule.markSendFailed).not.toHaveBeenCalled();
    });

    it('marks "send_failed" at once for a deposit that must not be retried', async () => {
      const documentsService = {
        runAction: vi.fn(),
        getType: vi.fn().mockReturnValue({ id: 'quote' }),
      } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);
      const error = new UncertainDepositError('to verify');

      await processor.onFailed(fakeJob(JOB_DATA, { attemptsMade: 1, attempts: 3 }), error);

      expect(markSendFailedModule.markSendFailed).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ documentId: 'doc-1', error }),
      );
    });

    // THE MUTATION TARGET #2's OTHER half: if this method (or the deliver path it eventually calls)
    // persisted "sent" on failure instead of calling markSendFailed once retries are exhausted, this
    // is the test that would catch it.
    it('marks "send_failed" once every attempt is exhausted (attemptsMade >= attempts)', async () => {
      const documentsService = {
        runAction: vi.fn(),
        getType: vi.fn().mockReturnValue({ id: 'quote' }),
      } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);
      const job = fakeJob(JOB_DATA, { attemptsMade: 3, attempts: 3 });
      const error = new Error('SMTP connection refused');

      await processor.onFailed(job, error);

      expect(markSendFailedModule.markSendFailed).toHaveBeenCalledWith(expect.any(Function), {
        companyId: 'company-1',
        typeId: 'quote',
        documentId: 'doc-1',
        actionId: 'send',
        error,
      });
    });

    // The structural belt: whatever reason markSendFailed might still throw for (its own
    // "document no longer exists" case is the FIRST belt, in mark-send-failed.ts itself — this test
    // proves the SECOND, unconditional one right here). `onFailed` is a BullMQ `@OnWorkerEvent`
    // listener, not a retried job attempt: if it let an exception escape, that becomes an unhandled
    // promise rejection, and Node kills the ENTIRE process for it — exactly what happened twice on
    // 2026-08-31. If the try/catch around `markSendFailed` were ever removed, this test would fail via
    // an unhandled rejection rather than a clean assertion failure — see the mutation note below.
    it('never rejects even if markSendFailed itself throws — logs the error instead of taking the process down', async () => {
      const documentsService = {
        runAction: vi.fn(),
        getType: vi.fn().mockReturnValue({ id: 'quote' }),
      } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);
      const job = fakeJob(JOB_DATA, { attemptsMade: 3, attempts: 3 });
      const loggerErrorSpy = vi
        .spyOn((processor as unknown as { logger: Logger }).logger, 'error')
        .mockImplementation(() => undefined);
      (markSendFailedModule.markSendFailed as Mock).mockRejectedValue(
        new Error('markSendFailed blew up unexpectedly'),
      );

      await expect(processor.onFailed(job, new Error('SMTP connection refused'))).resolves.toBeUndefined();

      expect(loggerErrorSpy).toHaveBeenCalledWith(expect.stringContaining('markSendFailed itself failed'));
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('markSendFailed blew up unexpectedly'),
      );
    });

    it('is a no-op for an undefined job (BullMQ can hand this event no job at all)', async () => {
      const documentsService = { runAction: vi.fn() } as unknown as DocumentsService;
      const processor = new DocumentActionProcessor(documentsService);

      await expect(processor.onFailed(undefined, new Error('x'))).resolves.toBeUndefined();
      expect(markSendFailedModule.markSendFailed).not.toHaveBeenCalled();
    });

    it.each([SCHEDULE_SWEEP_JOB_NAME, SCHEDULE_OCCURRENCE_JOB_NAME])(
      'never calls markSendFailed for a "%s" job — its own failure is recorded elsewhere (DocumentScheduleSweepRunner)',
      async (jobName) => {
        const documentsService = { runAction: vi.fn(), getType: vi.fn() } as unknown as DocumentsService;
        const processor = new DocumentActionProcessor(documentsService);
        const job = {
          id: 'x',
          name: jobName,
          data: { companyId: 'c', typeId: 'invoice', documentId: 'd', actionId: 'duplicate' },
          attemptsMade: 1,
          opts: { attempts: 1 },
        } as unknown as import('bullmq').Job<DocumentActionJobData>;

        await processor.onFailed(job, new Error('boom'));

        expect(markSendFailedModule.markSendFailed).not.toHaveBeenCalled();
      },
    );

    describe('a declarative report job', () => {
      const REPORT_DATA: ReportJobData = {
        companyId: 'company-1',
        documentId: 'doc-1',
        typeId: 'invoice',
        providerId: 'nav',
      };

      function reportJob(overrides: { attemptsMade?: number; attempts?: number } = {}) {
        return {
          id: 'report-1',
          name: DOCUMENT_REPORT_JOB_NAME,
          data: REPORT_DATA,
          attemptsMade: overrides.attemptsMade ?? 1,
          opts: { attempts: overrides.attempts ?? 3 },
        } as unknown as import('bullmq').Job<DocumentActionJobData>;
      }

      it('never calls markSendFailed — a report job has no "send" action vocabulary at all', async () => {
        const documentsService = { runAction: vi.fn(), getType: vi.fn() } as unknown as DocumentsService;
        const recordTerminalFailure = vi.fn();
        const reportingRunner = { runReport: vi.fn(), recordTerminalFailure } as unknown as ReportingRunner;
        const processor = new DocumentActionProcessor(
          documentsService,
          undefined,
          undefined,
          reportingRunner,
        );

        await processor.onFailed(reportJob({ attemptsMade: 3, attempts: 3 }), new Error('boom'));

        expect(markSendFailedModule.markSendFailed).not.toHaveBeenCalled();
      });

      it('does NOT record a terminal failure while more retries remain', async () => {
        const documentsService = { runAction: vi.fn() } as unknown as DocumentsService;
        const recordTerminalFailure = vi.fn();
        const reportingRunner = { runReport: vi.fn(), recordTerminalFailure } as unknown as ReportingRunner;
        const processor = new DocumentActionProcessor(
          documentsService,
          undefined,
          undefined,
          reportingRunner,
        );

        await processor.onFailed(reportJob({ attemptsMade: 1, attempts: 3 }), new Error('transient'));

        expect(recordTerminalFailure).not.toHaveBeenCalled();
      });

      // The defect this guards against — "a declarative failure breaks the invoice's status":
      // this proves the ONLY thing a terminal report failure ever touches is
      // `ReportingRunner.recordTerminalFailure` (which journals `report:failed`, see
      // `reporting-runner.spec.ts`), never `markSendFailed`/the document's own status.
      it('records the terminal failure once every retry is exhausted, and NEVER touches markSendFailed', async () => {
        const documentsService = { runAction: vi.fn(), getType: vi.fn() } as unknown as DocumentsService;
        const recordTerminalFailure = vi.fn().mockResolvedValue(undefined);
        const reportingRunner = { runReport: vi.fn(), recordTerminalFailure } as unknown as ReportingRunner;
        const processor = new DocumentActionProcessor(
          documentsService,
          undefined,
          undefined,
          reportingRunner,
        );
        const error = new Error('NAV HTTP 500, every retry exhausted');

        await processor.onFailed(reportJob({ attemptsMade: 3, attempts: 3 }), error);

        expect(recordTerminalFailure).toHaveBeenCalledWith(REPORT_DATA, error);
        expect(markSendFailedModule.markSendFailed).not.toHaveBeenCalled();
      });

      it('records at once an error BullMQ will not retry', async () => {
        const documentsService = { runAction: vi.fn() } as unknown as DocumentsService;
        const recordTerminalFailure = vi.fn().mockResolvedValue(undefined);
        const reportingRunner = { runReport: vi.fn(), recordTerminalFailure } as unknown as ReportingRunner;
        const processor = new DocumentActionProcessor(
          documentsService,
          undefined,
          undefined,
          reportingRunner,
        );
        const error = Object.assign(new Error('to verify'), { name: 'UnrecoverableError' });

        await processor.onFailed(reportJob({ attemptsMade: 1, attempts: 3 }), error);

        expect(recordTerminalFailure).toHaveBeenCalledWith(REPORT_DATA, error);
      });

      it('never rejects even if recordTerminalFailure itself throws (belt and suspenders)', async () => {
        const documentsService = { runAction: vi.fn() } as unknown as DocumentsService;
        const recordTerminalFailure = vi.fn().mockRejectedValue(new Error('journal write blew up'));
        const reportingRunner = { runReport: vi.fn(), recordTerminalFailure } as unknown as ReportingRunner;
        const processor = new DocumentActionProcessor(
          documentsService,
          undefined,
          undefined,
          reportingRunner,
        );
        const loggerErrorSpy = vi
          .spyOn((processor as unknown as { logger: Logger }).logger, 'error')
          .mockImplementation(() => undefined);

        await expect(
          processor.onFailed(reportJob({ attemptsMade: 3, attempts: 3 }), new Error('original failure')),
        ).resolves.toBeUndefined();

        expect(loggerErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('recordTerminalFailure itself failed'),
        );
      });
    });
  });
});
