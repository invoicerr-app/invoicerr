/**
 * The transport-copy provider: deposits a copy through a connected transport the obligation lists,
 * treats a delivery through one of them as the declaration, and refuses by name when nothing can
 * carry the copy. Country codes here are test data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';
import * as countryPolicy from '../../country-policy/country-policy';
import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { TransportRegistry } from '../../transports/transport-registry';
import { DeclaredInvoice } from '../declaration-provider';
import { ReportingObligationCatalogV2 } from '../obligation-catalog';
import { CountryReportingObligationFileV2 } from '../obligation-v2';
import {
  buildTransportCopyDeclarationProvider,
  TRANSPORT_COPY_DELIVERED,
  TRANSPORT_COPY_DEPOSITED,
  TRANSPORT_COPY_PROVIDER_ID,
} from './transport-copy-declaration-provider';

vi.mock('../../country-policy/country-policy');

const mockedCountry = countryPolicy.resolveCompanyCountryCode as unknown as ReturnType<typeof vi.fn>;

const file: CountryReportingObligationFileV2 = {
  countryCode: 'ZZ',
  obligations: [
    {
      id: 'transport-copy:invoice:international',
      authority: { countryCode: 'ZZ' },
      kind: 'data',
      trigger: 'sent',
      scope: { documentTypes: ['invoice', 'credit-note'], transactions: [{ transactions: 'international' }] },
      legalBasis: { provenance: { kind: 'unverified', resolutionNote: 'test fixture' } },
      channels: [
        { dischargedBy: 'transport', id: 'ws', unit: 'document' },
        { dischargedBy: 'transport', id: 'mail', unit: 'document' },
        { dischargedBy: 'provider', id: TRANSPORT_COPY_PROVIDER_ID, unit: 'document' },
      ],
    },
  ],
};
const catalog = new ReportingObligationCatalogV2([file]);

function invoice(
  { vatNumber, legalId, typeId }: { vatNumber?: string; legalId?: string; typeId?: string } = {
    vatNumber: 'DE123456789',
  },
): DeclaredInvoice {
  return {
    documentId: 'doc-1',
    typeId: typeId ?? 'invoice',
    number: 'INV-1',
    issueDate: '2027-03-01',
    currency: 'EUR',
    seller: {},
    buyer: { countryCode: 'DE', vatNumber, legalId },
    lines: [],
    netTotal: 100,
    vatTotal: 0,
    grossTotal: 100,
  } as unknown as DeclaredInvoice;
}

function channels(rows: { providerId: string; isActive: boolean }[]): ChannelCredentialsService {
  return { listCompanyChannels: vi.fn().mockResolvedValue(rows) } as unknown as ChannelCredentialsService;
}

function transportsWith(...ids: string[]) {
  return transportsDeliveringCreditNotes(true, ...ids);
}

function transportsDeliveringCreditNotes(deliversCreditNotes: boolean, ...ids: string[]) {
  const send = vi.fn().mockResolvedValue({ message: 'Submitted', reference: 'ZZ001_00001.xml' });
  const transports = {
    has: (id: string) => ids.includes(id),
    resolve: () => ({ send, deliversCreditNotes }),
  } as unknown as TransportRegistry;
  return { transports, send };
}

function document(overrides: Record<string, unknown> = {}) {
  return { id: 'doc-1', typeId: 'invoice', channelProviderId: null, transportRef: null, ...overrides };
}

describe('buildTransportCopyDeclarationProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedCountry.mockResolvedValue('ZZ');
  });

  it('deposits the copy through the first connected transport the obligation lists', async () => {
    const { transports, send } = transportsWith('ws', 'mail');
    const loaded = document();
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([
        { providerId: 'email', isActive: true },
        { providerId: 'ws', isActive: false },
        { providerId: 'mail', isActive: true },
      ]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(loaded),
    });

    const result = await provider.declare('company-1', invoice());

    expect(send).toHaveBeenCalledWith({ companyId: 'company-1', document: loaded, label: 'invoice' });
    expect(result).toMatchObject({
      statusCode: TRANSPORT_COPY_DEPOSITED,
      authorityId: 'ZZ001_00001.xml',
      referenceKind: 'synthesized',
      rawPayload: { transportId: 'mail', transportRef: 'ZZ001_00001.xml' },
    });
  });

  it('treats a delivery through a copy transport as the declaration and deposits nothing', async () => {
    const { transports, send } = transportsWith('ws', 'mail');
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'mail', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi
        .fn()
        .mockResolvedValue(document({ channelProviderId: 'mail', transportRef: 'F1.xml' })),
    });

    const result = await provider.declare('company-1', invoice());

    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      statusCode: TRANSPORT_COPY_DELIVERED,
      authorityId: 'F1.xml',
      referenceKind: 'platform',
    });
  });

  it('refuses by name when no listed transport is connected', async () => {
    const { transports, send } = transportsWith('ws', 'mail');
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'email', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(document()),
    });

    const error = await provider.declare('company-1', invoice()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ChannelNotConnectedError);
    expect((error as Error).message).toContain('ws, mail');
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses when the company country lists no copy transport at all', async () => {
    mockedCountry.mockResolvedValue('YY');
    const { transports } = transportsWith('ws', 'mail');
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'mail', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(document()),
    });

    await expect(provider.declare('company-1', invoice())).rejects.toBeInstanceOf(ChannelNotConnectedError);
  });

  it('deposits the copy for a buyer identified by its tax identifier only', async () => {
    const { transports, send } = transportsWith('mail');
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'mail', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(document()),
    });

    const result = await provider.declare('company-1', invoice({ legalId: 'ID-1' }));

    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ statusCode: TRANSPORT_COPY_DEPOSITED });
  });

  it('refuses a buyer with no identifier rather than sending a copy the authority would reject', async () => {
    const { transports, send } = transportsWith('ws', 'mail');
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'mail', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(document()),
    });

    const error = await provider.declare('company-1', invoice({})).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ChannelNotConnectedError);
    expect((error as Error).message).toContain('VAT number');
    expect(send).not.toHaveBeenCalled();
  });

  it('still journals a deposit when the transport returns no reference', async () => {
    const send = vi.fn().mockResolvedValue({ message: 'Submitted' });
    const transports = { has: () => true, resolve: () => ({ send }) } as unknown as TransportRegistry;
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'ws', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(document()),
    });

    const result = await provider.declare('company-1', invoice());

    expect(result).toMatchObject({ statusCode: TRANSPORT_COPY_DEPOSITED, authorityId: 'ws:doc-1' });
  });

  it('deposits a credit note copy built from the invoice it corrects', async () => {
    const { transports, send } = transportsWith('mail');
    const loaded = document({ id: 'note-1', typeId: 'credit-note' });
    const formatSource = { descriptor: {}, document: { id: 'note-1', data: { client: 'client-1' } } };
    const resolveCreditNoteSource = vi.fn().mockResolvedValue(formatSource);
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'mail', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(loaded),
      resolveCreditNoteSource,
    });

    const result = await provider.declare(
      'company-1',
      invoice({ vatNumber: 'DE123456789', typeId: 'credit-note' }),
    );

    expect(resolveCreditNoteSource).toHaveBeenCalledWith('company-1', loaded, expect.anything());
    expect(send).toHaveBeenCalledWith({
      companyId: 'company-1',
      document: loaded,
      label: 'credit-note',
      formatSource,
    });
    expect(result).toMatchObject({ statusCode: TRANSPORT_COPY_DEPOSITED });
  });

  it('never resolves a credit note source for an invoice', async () => {
    const { transports, send } = transportsWith('mail');
    const resolveCreditNoteSource = vi.fn();
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'mail', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(document()),
      resolveCreditNoteSource,
    });

    await provider.declare('company-1', invoice());

    expect(resolveCreditNoteSource).not.toHaveBeenCalled();
    expect(send.mock.calls[0][0]).not.toHaveProperty('formatSource');
  });

  it('refuses a credit note copy through a transport that cannot carry a credit note', async () => {
    const { transports, send } = transportsDeliveringCreditNotes(false, 'mail');
    const provider = buildTransportCopyDeclarationProvider({
      channelCredentials: channels([{ providerId: 'mail', isActive: true }]),
      transports,
      catalog,
      loadDocument: vi.fn().mockResolvedValue(document({ typeId: 'credit-note' })),
      resolveCreditNoteSource: vi.fn(),
    });

    const error = await provider
      .declare('company-1', invoice({ vatNumber: 'DE123456789', typeId: 'credit-note' }))
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ChannelNotConnectedError);
    expect((error as Error).message).toContain('cannot carry a credit note');
    expect(send).not.toHaveBeenCalled();
  });
});
