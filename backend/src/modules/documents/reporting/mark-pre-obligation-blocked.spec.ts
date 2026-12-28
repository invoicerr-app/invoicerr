/** Against a real Postgres: the pass relies on the journal's unique index to add nothing twice. */
import prisma from '@/prisma/prisma.service';

import { journalSyntheticEvent } from '../conformity/authority-events.persistence';
import { resolveCompanyProfile } from '../country-policy/country-policy';
import { markPreObligationBlockedDeclarations } from './mark-pre-obligation-blocked';
import { FRENCH_PA_PROVIDER_ID } from './providers/fr-pa-declaration-provider';
import {
  REPORT_BLOCKED_STATUS_CODE,
  REPORT_FAILED_STATUS_CODE,
  REPORT_NOT_REQUIRED_STATUS_CODE,
} from './report-job';

describe('markPreObligationBlockedDeclarations', () => {
  let companyId: string;
  const companyIds: string[] = [];

  async function createCompany(country: string, reportingProfile?: Record<string, string>): Promise<string> {
    const company = await prisma.company.create({
      data: {
        name: 'Pre Obligation Co',
        foundedAt: new Date('2020-01-01'),
        address: '1 rue de Test',
        postalCode: '75000',
        city: 'Paris',
        country,
        phone: '+33100000000',
        email: `pre-obligation-${Date.now()}-${companyIds.length}@example.com`,
        reportingProfile,
      },
    });
    companyIds.push(company.id);
    return company.id;
  }

  beforeAll(async () => {
    companyId = await createCompany('France');
  });

  afterAll(async () => {
    await prisma.documentAuthorityEvent.deleteMany({ where: { companyId: { in: companyIds } } });
    await prisma.documentInstance.deleteMany({ where: { companyId: { in: companyIds } } });
    await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  });

  async function blockedInvoice(
    issueDate: string,
    subjectKey = 'pay-1',
    owner = companyId,
    providerId = FRENCH_PA_PROVIDER_ID,
  ): Promise<string> {
    const invoice = await prisma.documentInstance.create({
      data: { companyId: owner, typeId: 'invoice', status: 'sent', data: { issueDate } },
    });
    await journalSyntheticEvent(
      owner,
      invoice.id,
      providerId,
      REPORT_BLOCKED_STATUS_CODE,
      'No client type.',
      undefined,
      subjectKey,
    );
    return invoice.id;
  }

  async function journalOf(documentId: string) {
    const events = await prisma.documentAuthorityEvent.findMany({
      where: { documentId },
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

  it('judges a 2026 invoice on the start date of the company when its profile tells it', async () => {
    const sme = await createCompany('France', { sizeCategory: 'SME', vatGroupMember: 'NOT_MEMBER' });
    const beforeOwnStart = await blockedInvoice('2026-10-01', 'pay-1', sme);
    const unknownProfile = await blockedInvoice('2026-10-01');

    await run();

    expect((await journalOf(beforeOwnStart)).map(([code]) => code)).toContain(
      REPORT_NOT_REQUIRED_STATUS_CODE,
    );
    expect(await journalOf(unknownProfile)).toEqual([[REPORT_BLOCKED_STATUS_CODE, 'pay-1']]);
  });

  it('leaves an obligation that has no start date', async () => {
    const portuguese = await createCompany('Portugal');
    const invoice = await blockedInvoice('2020-01-01', '', portuguese, 'pt-at');

    await run();

    expect(await journalOf(invoice)).toEqual([[REPORT_BLOCKED_STATUS_CODE, '']]);
  });

  it('reports a row it cannot read and goes on with the others', async () => {
    const broken = await createCompany('France');
    const unreadable = await blockedInvoice('2025-03-01', 'pay-1', broken);
    const readable = await blockedInvoice('2025-03-01');
    const reported: string[] = [];

    await markPreObligationBlockedDeclarations(
      (documentId) => reported.push(documentId),
      async (id) => {
        if (id === broken) throw new Error('unreadable profile');
        return resolveCompanyProfile(id);
      },
    );

    expect(reported).toContain(unreadable);
    expect((await journalOf(readable)).map(([code]) => code)).toContain(REPORT_NOT_REQUIRED_STATUS_CODE);
  });

  it('settles a subject that was blocked then failed', async () => {
    const invoice = await blockedInvoice('2025-03-01');
    await journalSyntheticEvent(
      companyId,
      invoice,
      FRENCH_PA_PROVIDER_ID,
      REPORT_FAILED_STATUS_CODE,
      'No answer.',
      undefined,
      'pay-1',
    );

    await run();

    expect((await journalOf(invoice)).map(([code]) => code)).toContain(REPORT_NOT_REQUIRED_STATUS_CODE);
  });
});
