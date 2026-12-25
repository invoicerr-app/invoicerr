/** The paginated client list, against the real test Postgres. */

import { vi } from 'vitest';

vi.mock('../webhooks/webhook-dispatcher.service', () => ({
  WebhookDispatcherService: vi.fn(),
}));

import prisma from '@/prisma/prisma.service';

import { VatValidationPort } from '../documents/tax/vat-validation';
import { WebhookDispatcherService } from '../webhooks/webhook-dispatcher.service';
import { ClientsService } from './clients.service';

describe('ClientsService#getClients - search, filters and counts cover every page', () => {
  let companyId: string;
  const service = new ClientsService(
    { dispatch: vi.fn() } as unknown as WebhookDispatcherService,
    { validate: vi.fn() } as unknown as VatValidationPort,
  );

  beforeAll(async () => {
    const company = await prisma.company.create({
      data: {
        name: 'Client List Co',
        foundedAt: new Date('2020-01-01'),
        address: '1 Test Street',
        postalCode: '00000',
        city: 'Testville',
        country: 'France',
        countryCode: 'FR',
        phone: '+33000000000',
        email: `client-list-${Date.now()}@example.com`,
      },
    });
    companyId = company.id;
    const base = { companyId, address: 'Somewhere', postalCode: '75000', city: 'Paris', country: 'France' };
    for (let i = 0; i < 11; i++) {
      await prisma.client.create({ data: { ...base, name: `Client ${String(i).padStart(2, '0')}` } });
    }
    await prisma.client.create({ data: { ...base, name: 'Zeta München', isSupplier: true } });
    await prisma.client.create({ data: { ...base, name: 'Zulu', isActive: false } });
  });

  afterAll(async () => {
    await prisma.client.deleteMany({ where: { companyId } });
    await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
  });

  it('counts every client, not the loaded page', async () => {
    const result = await service.getClients(companyId, '1');
    expect(result.clients).toHaveLength(10);
    expect(result.pageCount).toBe(2);
    expect(result.counts).toEqual({ all: 13, active: 12, inactive: 1, suppliers: 1 });
  });

  it('finds a client that sits on page 2, whatever the case', async () => {
    const result = await service.getClients(companyId, '1', { search: 'münchen' });
    expect(result.clients.map((c) => c.name)).toEqual(['Zeta München']);
    expect(result.pageCount).toBe(1);
  });

  it('applies the status and supplier filters before paginating', async () => {
    const inactive = await service.getClients(companyId, '1', { status: 'inactive' });
    expect(inactive.clients.map((c) => c.name)).toEqual(['Zulu']);
    const suppliers = await service.getClients(companyId, '1', { role: 'supplier' });
    expect(suppliers.clients.map((c) => c.name)).toEqual(['Zeta München']);
  });
});
