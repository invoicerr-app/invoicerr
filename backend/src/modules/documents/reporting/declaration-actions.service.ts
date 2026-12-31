/**
 * The two things a person can do with a blocked or failed declaration: send it again, or state that
 * it is on the platform. Both add a journal row naming that person; nothing is rewritten.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { logger } from '@/logger/logger.service';
import prisma from '@/prisma/prisma.service';

import { journalSyntheticEvent } from '../conformity/authority-events.persistence';
import { DocumentQueueDispatcher } from '../queue/document-queue.dispatcher';
import { declarationProviderIds } from './list-declarations';
import {
  DECLARATION_ANSWER_REQUIRED_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_MARKED_DONE_STATUS_CODE,
  REPORT_RETRIED_STATUS_CODE,
  ReportJobData,
} from './report-job';
import { openEntryOf } from './subject-state';

export interface DeclarationActor {
  id: string;
  name: string;
}

export interface DeclarationActionResult {
  statusCode: string;
}

interface OpenDeclaration {
  job: ReportJobData;
  subjectKey: string;
  documentStatus: string;
}

@Injectable()
export class DeclarationActionsService {
  constructor(private readonly queueDispatcher: DocumentQueueDispatcher) {}

  async retry(
    companyId: string,
    eventId: string,
    actor: DeclarationActor,
    alreadyDeclared?: unknown,
  ): Promise<DeclarationActionResult> {
    if (alreadyDeclared !== undefined && typeof alreadyDeclared !== 'boolean') {
      throw new BadRequestException('"alreadyDeclared" must be true or false.');
    }
    const open = await this.openDeclaration(companyId, eventId);
    if (open.job.paymentId) await this.assertNotCancelled(companyId, open.job.paymentId);
    // The tool an imported invoice came from may have declared it since: always asked.
    const imported = open.documentStatus === 'imported';
    if (imported && alreadyDeclared === undefined) {
      throw new BadRequestException({
        code: DECLARATION_ANSWER_REQUIRED_CODE,
        message:
          'Nothing was sent. The invoice was imported: say whether this was already declared ' +
          '(alreadyDeclared, true or false).',
      });
    }
    await this.assertNotRunning(open.job);
    if (imported && alreadyDeclared) {
      return this.journalMarkedDone(open, actor, `Marked as already declared by ${actor.name}.`);
    }

    await this.claim(open, REPORT_RETRIED_STATUS_CODE, `Retry requested by ${actor.name}.`, actor);
    try {
      await this.queueDispatcher.enqueueReport(open.job);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('Failed to enqueue a declaration retry', {
        category: 'documents',
        details: { documentId: open.job.documentId, providerId: open.job.providerId, message },
      });
      const reason = `Could not enqueue the declaration job: ${message}`;
      await this.journal(open, REPORT_FAILED_STATUS_CODE, reason);
      return { statusCode: REPORT_FAILED_STATUS_CODE };
    }
    return { statusCode: REPORT_RETRIED_STATUS_CODE };
  }

  async markDone(
    companyId: string,
    eventId: string,
    actor: DeclarationActor,
  ): Promise<DeclarationActionResult> {
    const open = await this.openDeclaration(companyId, eventId);
    await this.assertNotRunning(open.job);
    return this.journalMarkedDone(open, actor, `Marked as done by ${actor.name}.`);
  }

  private async journalMarkedDone(
    open: OpenDeclaration,
    actor: DeclarationActor,
    reason: string,
  ): Promise<DeclarationActionResult> {
    await this.claim(open, REPORT_MARKED_DONE_STATUS_CODE, reason, actor);
    return { statusCode: REPORT_MARKED_DONE_STATUS_CODE };
  }

  /** `open.job.attempt` is the next number, so two concurrent requests collide on the unique index. */
  private async claim(
    open: OpenDeclaration,
    statusCode: string,
    reason: string,
    actor: DeclarationActor,
  ): Promise<void> {
    const journaled = await this.journal(open, statusCode, reason, { actor });
    if (journaled === 0) {
      throw new ConflictException('This declaration was just handled by someone else.');
    }
  }

  private journal(
    { job, subjectKey }: OpenDeclaration,
    statusCode: string,
    reason: string,
    rawPayload?: Record<string, unknown>,
  ): Promise<number> {
    return journalSyntheticEvent(
      job.companyId,
      job.documentId,
      job.providerId,
      statusCode,
      reason,
      new Date(),
      subjectKey,
      { attempt: job.attempt, rawPayload },
    );
  }

  private async openDeclaration(companyId: string, eventId: string): Promise<OpenDeclaration> {
    const entry = await prisma.documentAuthorityEvent.findFirst({
      where: { id: eventId, companyId, providerId: { in: declarationProviderIds() } },
      select: {
        documentId: true,
        providerId: true,
        subjectKey: true,
        document: { select: { typeId: true, status: true } },
      },
    });
    if (!entry) throw new NotFoundException('Declaration not found.');
    const { documentId, providerId, subjectKey } = entry;
    const events = await prisma.documentAuthorityEvent.findMany({
      where: { companyId, documentId, providerId, subjectKey },
      select: { id: true, statusCode: true, attempt: true, createdAt: true },
    });
    if (openEntryOf(events)?.id !== eventId) {
      throw new ConflictException('This line is already settled or has a newer entry.');
    }
    return {
      subjectKey,
      documentStatus: entry.document.status,
      job: {
        companyId,
        documentId,
        providerId,
        typeId: entry.document.typeId,
        attempt: Math.max(...events.map((event) => event.attempt)) + 1,
        ...(subjectKey ? { paymentId: subjectKey } : {}),
      },
    };
  }

  private async assertNotCancelled(companyId: string, paymentId: string): Promise<void> {
    const payment = await prisma.documentPayment.findFirst({
      where: { id: paymentId, companyId },
      select: { reversedBy: { select: { id: true } } },
    });
    if (!payment || payment.reversedBy) {
      throw new BadRequestException('This payment was cancelled: there is nothing to declare.');
    }
  }

  private async assertNotRunning(job: ReportJobData): Promise<void> {
    if (await this.queueDispatcher.isReportPending(job)) {
      throw new ConflictException('This declaration is still being processed. Try again in a moment.');
    }
  }
}
