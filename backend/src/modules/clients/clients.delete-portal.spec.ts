import { vi } from 'vitest';

vi.mock('../webhooks/webhook-dispatcher.service', () => ({
  WebhookDispatcherService: vi.fn(),
}));

import { ClientsService } from './clients.service';
import { WebhookDispatcherService } from '../webhooks/webhook-dispatcher.service';
import { VatValidationPort } from '../documents/tax/vat-validation';
import prisma from '@/prisma/prisma.service';

const fakeWebhookDispatcher = {
  dispatch: vi.fn().mockResolvedValue(undefined),
} as unknown as WebhookDispatcherService;

const fakeVatValidator = { validate: vi.fn() } as unknown as VatValidationPort;

describe('ClientsService#deleteClient and portal access', () => {
  let companyId: string;
  const service = new ClientsService(fakeWebhookDispatcher, fakeVatValidator);

  beforeAll(async () => {
    const company = await prisma.company.create({
      data: {
        name: 'Portal Delete Co',
        foundedAt: new Date('2020-01-01'),
        address: '1 Test Street',
        postalCode: '00000',
        city: 'Testville',
        country: 'France',
        countryCode: 'FR',
        phone: '+33000000000',
        email: `portal-delete-${Date.now()}@example.com`,
      },
    });
    companyId = company.id;
  });

  afterAll(async () => {
    await prisma.client.deleteMany({ where: { companyId } });
    await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
  });

  it("revokes the deleted client's portal invites", async () => {
    const client = await service.createClient(companyId, {
      name: 'Portal Client SARL',
      country: 'France',
      currency: 'EUR',
      isActive: true,
    } as never);
    const token = await prisma.clientPortalToken.create({
      data: {
        companyId,
        clientId: client.id,
        tokenHash: `portal-delete-${Date.now()}`,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await service.deleteClient(companyId, client.id);

    const stored = await prisma.clientPortalToken.findUniqueOrThrow({ where: { id: token.id } });
    expect(stored.revokedAt).not.toBeNull();
  });
});
