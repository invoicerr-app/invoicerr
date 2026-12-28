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

  const create = (change: object) => service.createClient(companyId, { ...usClient, ...change } as never);

  it('refuses to create a client with a bad ZIP code or state', async () => {
    await expect(create({ postalCode: 'ABCDE' })).rejects.toThrow('postal code');
    await expect(create({ state: 'ZZ' })).rejects.toThrow('state');
  });

  it('keeps a stored bad value editable but refuses a new one', async () => {
    const created = await create({});
    const id = created!.id;
    const bad = { postalCode: '1', state: 'Narnia' };
    await prisma.client.update({ where: { id }, data: bad });
    const edit = (change: object) =>
      service.editClientsInfo(companyId, { ...usClient, ...bad, id, ...change } as never);

    const renamed = await edit({ name: 'Renamed' });
    expect(renamed!.name).toBe('Renamed');
    await expect(edit({ state: 'ZZ' })).rejects.toThrow('state');
    await expect(edit({ postalCode: '2' })).rejects.toThrow('postal code');
  });

  it('checks the stored address when the country changes to the United States', async () => {
    const created = await create({
      name: 'Moving Client',
      postalCode: '75000',
      state: 'IDF',
      country: 'France',
      countryCode: 'FR',
    });
    const move = { id: created!.id, name: 'Moving Client', country: 'United States', countryCode: 'US' };

    await expect(service.editClientsInfo(companyId, move as never)).rejects.toThrow(BadRequestException);
  });

  it('keeps a retired currency editable but refuses a change to another one', async () => {
    const created = await create({ name: 'Kuna Client' });
    const id = created!.id;
    await prisma.client.update({ where: { id }, data: { currency: 'HRK' } });
    const edit = (currency: string) =>
      service.editClientsInfo(companyId, { ...usClient, id, name: 'Kuna Client', currency } as never);

    const kept = await edit('HRK');
    expect(kept!.currency).toBe('HRK');
    await expect(edit('BGN')).rejects.toThrow('BGN');
  });

  it('rejects the row in the CSV import', async () => {
    const importer = new ClientImportService(webhooks, vat);
    const row = { ...usClient, name: 'Imported', rowNumber: 2, state: 'Narnia' };
    const preview = await importer.preview(companyId, [row]);

    expect(preview.rows[0]).toEqual(expect.objectContaining({ status: 'rejected' }));
  });
});
