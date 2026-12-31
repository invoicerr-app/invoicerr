import { BadRequestException } from '@nestjs/common';

import { wouldDeclarePayment } from '../reporting/on-document-event';
import { DECLARATION_ANSWER_REQUIRED_CODE } from '../reporting/report-job';

function readAlreadyDeclared(params: Record<string, unknown>): boolean | undefined {
  const value = params.alreadyDeclared;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new BadRequestException('"alreadyDeclared" must be true or false.');
  return value;
}

interface DeclarationAnswerCheck {
  companyId: string;
  documentId: string;
  status: string;
  params: Record<string, unknown>;
  payment: { amountMinor: number; paidAt: string };
}

/**
 * The tool an imported invoice came from may already have declared this payment. Called before
 * anything is written; the result goes to the declaration hook as it is. `answerMissing` tells the hook
 * that nobody was asked, so it must not send even if the payment has become declarable meanwhile.
 */
export async function checkDeclarationAnswer({
  companyId,
  documentId,
  status,
  params,
  payment,
}: DeclarationAnswerCheck): Promise<{ alreadyDeclared?: boolean; answerMissing?: boolean }> {
  if (status !== 'imported') return {};
  const alreadyDeclared = readAlreadyDeclared(params);
  if (alreadyDeclared !== undefined) return { alreadyDeclared };
  if (await wouldDeclarePayment({ companyId, typeId: 'invoice', documentId, payment })) {
    throw new BadRequestException({
      code: DECLARATION_ANSWER_REQUIRED_CODE,
      message:
        'This payment was not recorded. The invoice was imported and the payment would be declared: ' +
        'say whether it was already declared (params.alreadyDeclared, true or false).',
    });
  }
  return { answerMissing: true };
}
