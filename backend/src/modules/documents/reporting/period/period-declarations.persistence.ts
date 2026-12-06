import prisma from '@/prisma/prisma.service';

import { PeriodDeclarationRecord, PeriodDeclarationStore } from './period-declarations';

type Row = Awaited<ReturnType<typeof prisma.periodDeclaration.findFirstOrThrow>>;

function toRecord(row: Row): PeriodDeclarationRecord {
  return { ...row, status: row.status === 'filed' ? 'filed' : 'exported' };
}

export const prismaPeriodDeclarationStore: PeriodDeclarationStore = {
  async latestPerPeriod(companyId, obligationId) {
    const rows = await prisma.periodDeclaration.findMany({
      where: { companyId, obligationId },
      orderBy: { version: 'desc' },
    });
    const latest = new Map<string, Row>();
    for (const row of rows) if (!latest.has(row.periodKey)) latest.set(row.periodKey, row);
    return [...latest.values()].map(toRecord);
  },

  async latest(companyId, obligationId, periodKey) {
    const row = await prisma.periodDeclaration.findFirst({
      where: { companyId, obligationId, periodKey },
      orderBy: { version: 'desc' },
    });
    return row ? toRecord(row) : null;
  },

  async create(input) {
    return toRecord(await prisma.periodDeclaration.create({ data: { ...input, status: 'exported' } }));
  },

  async markFiled(id, filedAt) {
    return toRecord(
      await prisma.periodDeclaration.update({ where: { id }, data: { status: 'filed', filedAt } }),
    );
  },
};
