import { ConflictException } from '@nestjs/common';
import prisma from '@/prisma/prisma.service';

/** A deleted client is only marked inactive, so its documents still name it. */
export async function assertClientActive(companyId: string, data: Record<string, unknown>): Promise<void> {
  if (typeof data.client !== 'string') return;
  const inactive = await prisma.client.findFirst({
    where: { id: data.client, companyId, isActive: false },
    select: { id: true },
  });
  if (inactive) {
    throw new ConflictException(
      'This client is inactive. Edit the client to reactivate it, then try again.',
    );
  }
}
