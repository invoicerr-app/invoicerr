import prisma from '@/prisma/prisma.service';

/** Disables every enabled recurrence whose source document is addressed to this client. */
export async function pauseSchedulesForClient(companyId: string, clientId: string): Promise<void> {
  const sources = await prisma.documentInstance.findMany({
    where: { companyId, data: { path: ['client'], equals: clientId } },
    select: { id: true },
  });
  await prisma.documentSchedule.updateMany({
    where: { companyId, enabled: true, sourceDocumentId: { in: sources.map((source) => source.id) } },
    data: { enabled: false },
  });
}
