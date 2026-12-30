/** `createClient` builds the row from an explicit field list, over real Prisma. */
import { vi } from 'vitest';

vi.mock('../webhooks/webhook-dispatcher.service', () => ({
  WebhookDispatcherService: vi.fn(),
}));

import prisma from '@/prisma/prisma.service';

import { createClientsServiceForTest, createTestCompany } from '../documents/__tests__/issuable-client';
import { pickClientFields } from './client-fields';

const FIELDS = {
  description: 'A description',
  foundedAt: new Date('2019-05-04'),
  name: 'Every Field Co',
  address: '1 Main Avenue',
  addressLine2: 'Suite 2',
  postalCode: '57104',
  city: 'Sioux Falls',
  state: 'SD',
  country: 'United States',
  countryCode: 'US',
  language: 'fr',
  currency: 'USD',
  type: 'COMPANY',
  vatRegistered: false,
  kind: 'GOVERNMENT',
  isSupplier: true,
  customFields: {},
} as const;

describe('ClientsService.createClient field list', () => {
  let companyId: string;
  let otherCompanyId: string;

  beforeAll(async () => {
    companyId = (await createTestCompany('Create Fields Co')).id;
    otherCompanyId = (await createTestCompany('Create Fields Other Co')).id;
  });

  afterAll(async () => {
    await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
    await prisma.company.delete({ where: { id: otherCompanyId } }).catch(() => undefined);
  });

  it('picks every client field and nothing else', () => {
    const picked = pickClientFields({
      ...FIELDS,
      isActive: true,
      companyId: 'other',
      projects: { connect: [{ id: 'x' }] },
      salutation: 'Dr',
    } as never);

    expect(picked).toStrictEqual({ ...FIELDS });
  });

  it('stores every field, and the contacts', async () => {
    const created = await createClientsServiceForTest().createClient(companyId, {
      ...FIELDS,
      isActive: false,
      contacts: [{ firstName: 'Ada', lastName: 'Byron', email: 'ada@example.com', isPrimary: true }],
    } as never);

    expect(created).toMatchObject({
      ...FIELDS,
      isActive: false,
      companyId,
      contactEmail: 'ada@example.com',
    });
  });

  it('does not pass relation keys or other columns on to the new row', async () => {
    const otherClient = await prisma.client.create({
      data: { companyId: otherCompanyId, name: 'Other Client', country: 'France' },
    });
    const project = await prisma.project.create({
      data: { companyId: otherCompanyId, clientId: otherClient.id, name: 'Other Project' },
    });

    const created = await createClientsServiceForTest().createClient(companyId, {
      name: 'Relation Keys Co',
      country: 'France',
      companyId: otherCompanyId,
      salutation: 'Dr',
      projects: { connect: [{ id: project.id }] },
      partyIdentifiers: { create: [{ scheme: 'LEGAL_ID', value: '732829320' }] },
      paymentMethodRestrictions: { create: [{ methodId: 'any' }] },
      portalTokens: {
        create: [{ tokenHash: `create-fields-${Date.now()}`, companyId, expiresAt: new Date() }],
      },
    } as never);

    const row = await prisma.client.findUniqueOrThrow({
      where: { id: created!.id },
      include: {
        projects: true,
        partyIdentifiers: true,
        paymentMethodRestrictions: true,
        portalTokens: true,
      },
    });
    expect(row).toMatchObject({
      companyId,
      salutation: 'Mr',
      projects: [],
      partyIdentifiers: [],
      paymentMethodRestrictions: [],
      portalTokens: [],
    });
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).clientId).toBe(
      otherClient.id,
    );
  });
});
