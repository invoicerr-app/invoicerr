import { vi } from 'vitest';

vi.mock('../webhooks/webhook-dispatcher.service', () => ({
  WebhookDispatcherService: vi.fn(),
}));

import { BadRequestException } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';

import { VatValidationPort } from '../documents/tax/vat-validation';
import { WebhookDispatcherService } from '../webhooks/webhook-dispatcher.service';
import { ClientsService } from './clients.service';
import { ClientImportService } from './import/client-import.service';

const webhooks = { dispatch: vi.fn().mockResolvedValue(undefined) } as unknown as WebhookDispatcherService;
const vat: VatValidationPort = {
  validate: vi.fn().mockResolvedValue({ status: 'UNAVAILABLE', checkedAt: new Date(), source: 'test' }),
};
const usClient = {
  name: 'Sioux Falls Client',
  address: '1 Main Ave',
  postalCode: '57104',
  city: 'Sioux Falls',
  state: 'SD',
  country: 'United States',
  countryCode: 'US',
};

describe('ClientsService: US ZIP code and state', () => {
  let companyId: string;
  let service: ClientsService;

  beforeAll(async () => {
    const company = await prisma.company.create({
      data: {
        name: 'Address Format Co',
        foundedAt: new Date('2020-01-01'),
        address: '1 rue de Test',
        postalCode: '75000',
        city: 'Paris',
        country: 'France',
        countryCode: 'FR',
        phone: '+33100000000',
        email: `clients-address-format-${Date.now()}@example.com`,
      },
    });
    companyId = company.id;
    service = new ClientsService(webhooks, vat);
  });

  afterAll(async () => {
    await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
  });

  it.each([
    { postalCode: 'ABCDE' },
    { state: 'ZZ' },
  ])('refuses to create a client with %o', async (bad) => {
    await expect(service.createClient(companyId, { ...usClient, ...bad } as never)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('keeps a stored bad value editable but refuses a new one', async () => {
    const created = await service.createClient(companyId, usClient as never);
    const id = created!.id;
    await prisma.client.update({ where: { id }, data: { postalCode: '1', state: 'Narnia' } });
    const stored = { ...usClient, id, postalCode: '1', state: 'Narnia' };

    await expect(service.editClientsInfo(companyId, { ...stored, name: 'Renamed' } as never)).resolves.toEqual(
      expect.objectContaining({ name: 'Renamed' }),
    );
    await expect(service.editClientsInfo(companyId, { ...stored, state: 'ZZ' } as never)).rejects.toThrow(
      'state',
    );
    await expect(service.editClientsInfo(companyId, { ...stored, postalCode: '2' } as never)).rejects.toThrow(
      'postal code',
    );
  });

  it('checks the stored address when the country changes to the United States', async () => {
    const created = await service.createClient(companyId, {
      ...usClient,
      name: 'Moving Client',
      postalCode: '75000',
      state: 'IDF',
      country: 'France',
      countryCode: 'FR',
    } as never);

    await expect(
      service.editClientsInfo(companyId, {
        id: created!.id,
        name: 'Moving Client',
        country: 'United States',
        countryCode: 'US',
      } as never),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects the row in the CSV import', async () => {
    const preview = await new ClientImportService(webhooks, vat).preview(companyId, [
      { ...usClient, name: 'Imported', rowNumber: 2, state: 'Narnia' },
    ]);
    expect(preview.rows[0]).toEqual(expect.objectContaining({ status: 'rejected' }));
  });
});
