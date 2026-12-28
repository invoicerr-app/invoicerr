/** Against a real Postgres: the pass relies on the journal's unique index to add nothing twice. */
import prisma from '@/prisma/prisma.service';

import { journalSyntheticEvent } from '../conformity/authority-events.persistence';
import { markPreObligationBlockedDeclarations } from './mark-pre-obligation-blocked';
import { FRENCH_PA_PROVIDER_ID } from './providers/fr-pa-declaration-provider';
import { REPORT_BLOCKED_STATUS_CODE, REPORT_NOT_REQUIRED_STATUS_CODE } from './report-job';

describe('markPreObligationBlockedDeclarations', () => {
  let companyId: string;

  beforeAll(async () => {
    const company = await prisma.company.create({
      data: {
        name: 'Pre Obligation Co',
        foundedAt: new Date('2020-01-01'),
        address: '1 rue de Test',
        postalCode: '75000',
        city: 'Paris',
        country: 'France',
        phone: '+33100000000',
        email: `pre-obligation-${Date.now()}@example.com`,
      },
    });
    companyId = company.id;
  });

  afterAll(async () => {
    await prisma.documentAuthorityEvent.deleteMany({ where: { companyId } });
    await prisma.documentInstance.deleteMany({ where: { companyId } });
    await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
  });

  async function blockedInvoice(issueDate: string, subjectKey = 'pay-1'): Promise<string> {
    const invoice = await prisma.documentInstance.create({
      data: { companyId, typeId: 'invoice', status: 'sent', data: { issueDate } },
    });
    await journalSyntheticEvent(
      companyId,
      invoice.id,
      FRENCH_PA_PROVIDER_ID,
      REPORT_BLOCKED_STATUS_CODE,
      'No client type.',
      undefined,
      subjectKey,
    );
    return invoice.id;
  }

  async function journalOf(documentId: string) {
    const events = await prisma.documentAuthorityEvent.findMany({
      where: { companyId, documentId },
      orderBy: { createdAt: 'asc' },
    });
    return events.map((event) => [event.statusCode, event.subjectKey]);
  }

  // The pass reads every company's rows: another suite's row is not this one's concern.
  const run = () => markPreObligationBlockedDeclarations(() => undefined);

  it('adds one entry beside an old blocked row, keeps that row, and adds nothing the second time', async () => {
    const old = await blockedInvoice('2025-03-01');
    const recent = await blockedInvoice('2028-03-01');

    await run();
    await run();

    expect(await journalOf(old)).toEqual([
      [REPORT_BLOCKED_STATUS_CODE, 'pay-1'],
      [REPORT_NOT_REQUIRED_STATUS_CODE, 'pay-1'],
    ]);
    expect(await journalOf(recent)).toEqual([[REPORT_BLOCKED_STATUS_CODE, 'pay-1']]);
  });

  it('leaves a subject that was declared since', async () => {
    const declared = await blockedInvoice('2025-03-01', '');
    await journalSyntheticEvent(companyId, declared, FRENCH_PA_PROVIDER_ID, 'SUBMITTED', 'ok');

    await run();

    expect((await journalOf(declared)).map(([code]) => code)).toEqual([
      REPORT_BLOCKED_STATUS_CODE,
      'SUBMITTED',
    ]);
  });
});
