/**
 * The real `IopoleClient` over a mocked `fetch`, through the transport: what reaches the platform when
 * a deposit's answer is lost, and when the send is attempted again.
 */
import { vi, type Mock } from 'vitest';

import prisma from '@/prisma/prisma.service';
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { DocumentFormatProvider } from '../formats/format-provider';
import { buildIopoleTransport } from './iopole-transport';
import { DocumentTransportContext } from './transport-registry';

vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    company: { findUnique: vi.fn() },
    client: { findFirst: vi.fn() },
    documentInstance: { findMany: vi.fn() },
  },
}));

const mockedPrisma = prisma as unknown as {
  company: { findUnique: Mock };
  client: { findFirst: Mock };
  documentInstance: { findMany: Mock };
};

const NUMBER = 'INV-2026-0001';

const CTX: DocumentTransportContext = {
  companyId: 'company-1',
  label: 'Invoice',
  document: {
    id: 'doc-1',
    typeId: 'invoice',
    status: 'sending',
    data: { client: 'client-1' },
    createdAt: new Date('2026-03-10T10:00:00Z'),
    updatedAt: new Date('2026-03-10T10:00:00Z'),
    displayNumber: NUMBER,
  },
};

function transport() {
  const channelCredentials = {
    resolveActive: vi.fn().mockResolvedValue({
      providerId: 'iopole',
      channel: 'IOPOLE',
      environment: 'TEST',
      isActive: true,
      config: { clientId: 'a@b.test', clientSecret: 's', customerId: 'c-1' },
    }),
  } as unknown as ChannelCredentialsService;
  const facturxFormatProvider: DocumentFormatProvider = {
    id: 'facturx',
    syntax: 'FACTURX',
    mime: 'application/pdf',
    build: vi.fn().mockResolvedValue({ bytes: new Uint8Array([1]), validation: { valid: true, errors: [] } }),
  };
  return buildIopoleTransport({ channelCredentials, facturxFormatProvider });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function entry(state: string, number: string | undefined = NUMBER, invoiceId = 'uuid-held') {
  return { metadata: { invoiceId, state }, businessData: number ? { invoiceId: number } : undefined };
}

/** `search` answers the first search page; `deposit` answers each `POST /v1/invoice`. */
function platform(options: { search?: () => unknown[]; deposit?: () => Response | Promise<Response> }) {
  const deposits: string[] = [];
  const searches: URL[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/token')) return json({ access_token: 't', expires_in: 1740 });
      if (url.pathname === '/v1.1/invoice/search') {
        searches.push(url);
        const first = url.searchParams.get('offset') === '0';
        return json({ data: first ? (options.search?.() ?? []) : [] });
      }
      deposits.push(`${init.method} ${url.pathname}`);
      return options.deposit ? options.deposit() : json({ type: 'INVOICE', id: 'uuid-new' }, 201);
    }),
  );
  return { deposits, searches };
}

describe('Iopole deposit - never sent again blindly', () => {
  beforeEach(() => {
    const party = { address: '1 rue', city: 'Paris', postalCode: '75002', country: 'France' };
    mockedPrisma.company.findUnique.mockResolvedValue({ id: 'company-1', name: 'Seller', ...party });
    mockedPrisma.client.findFirst.mockResolvedValue({ id: 'client-1', name: 'Buyer', ...party });
    mockedPrisma.documentInstance.findMany.mockResolvedValue([]);
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['the connection drops after reception', () => Promise.reject(new Error('socket hang up'))],
    ['the platform answers 500', () => json({ message: 'boom' }, 500)],
    [
      'the answer is unreadable',
      () => new Response('{"type":', { status: 201, headers: { 'content-type': 'application/json' } }),
    ],
  ])('deposits once when %s, then adopts the deposit on the next attempt', async (_name, deposit) => {
    let received = false;
    const { deposits } = platform({
      search: () => (received ? [entry('PENDING')] : []),
      deposit: () => {
        received = true;
        return deposit();
      },
    });

    await expect(transport().send(CTX)).rejects.toMatchObject({
      name: 'UnrecoverableError',
      message: expect.stringMatching(/to verify, Iopole may have received/),
    });
    await expect(transport().send(CTX)).resolves.toMatchObject({ reference: 'uuid-held' });
    expect(deposits).toEqual(['POST /v1/invoice']);
  });

  it('searches outbound invoices from the day before the document was created', async () => {
    const { searches } = platform({});

    await transport().send(CTX);

    expect(searches[0].searchParams.get('q')).toBe(
      'invoice.direction:"OUTBOUND" AND invoice.createDate:>=2026-03-09',
    );
    expect(searches[0].searchParams.get('expand')).toBe('businessData');
  });

  it.each(['INVALID', 'CONVERSION_FAILED'])('deposits again after a refused file (%s)', async (state) => {
    const { deposits } = platform({ search: () => [entry(state)] });

    await expect(transport().send(CTX)).resolves.toMatchObject({ reference: 'uuid-new' });
    expect(deposits).toHaveLength(1);
  });

  it('adopts the original when a DUPLICATED copy is listed next to it', async () => {
    const { deposits } = platform({
      search: () => [entry('DUPLICATED', NUMBER, 'uuid-copy'), entry('DELIVERED')],
    });

    await expect(transport().send(CTX)).resolves.toMatchObject({ reference: 'uuid-held' });
    expect(deposits).toHaveLength(0);
  });

  it.each([
    ['two originals share the number', [entry('DELIVERED'), entry('PENDING', NUMBER, 'uuid-2')]],
    ['only a DUPLICATED copy is listed', [entry('DUPLICATED')]],
    ['the match was rejected for routing', [entry('WRONG_ROUTING')]],
    ['an entry shows no number', [entry('PENDING', '')]],
  ])('sends nothing when %s', async (_name, entries) => {
    const { deposits } = platform({ search: () => entries });

    await expect(transport().send(CTX)).rejects.toThrow(/to verify/);
    expect(deposits).toHaveLength(0);
  });

  it('sends nothing when the search answer is unreadable', async () => {
    const { deposits } = platform({
      search: () => {
        throw new Error('search down');
      },
    });

    await expect(transport().send(CTX)).rejects.toThrow(/Iopole deposit failed/);
    expect(deposits).toHaveLength(0);
  });

  it('ignores an entry without a number that another document was sent as', async () => {
    mockedPrisma.documentInstance.findMany.mockResolvedValue([{ transportRef: 'uuid-other' }]);
    const { deposits } = platform({ search: () => [entry('PENDING', '', 'uuid-other')] });

    await expect(transport().send(CTX)).resolves.toMatchObject({ reference: 'uuid-new' });
    expect(deposits).toHaveLength(1);
    expect(mockedPrisma.documentInstance.findMany).toHaveBeenCalledWith({
      where: { companyId: 'company-1', id: { not: 'doc-1' }, transportRef: { in: ['uuid-other'] } },
      select: { transportRef: true },
    });
  });

  it('finds a deposit listed beyond the offset cap by splitting the creation period', async () => {
    const day = (index: number) => `2026-03-${String(10 + (index % 20)).padStart(2, '0')}`;
    const held = Array.from({ length: 1500 }, (_, index) => ({
      day: day(index),
      entry: entry('DELIVERED', index === 1499 ? NUMBER : `OTHER-${index}`, `uuid-${index}`),
    }));
    const offsets: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/token')) return json({ access_token: 't', expires_in: 1740 });
        const q = url.searchParams.get('q') ?? '';
        const from = q.match(/>=([\d-]+)/)?.[1] ?? '';
        const to = q.match(/<=([\d-]+)/)?.[1] ?? '9999-12-31';
        const offset = Number(url.searchParams.get('offset'));
        offsets.push(offset);
        if (offset > 1000) return json({ message: 'offset too large' }, 400);
        const matching = held.filter((item) => item.day >= from && item.day <= to);
        const page = matching.slice(offset, offset + Number(url.searchParams.get('limit')));
        return json({ data: page.map((item) => item.entry) });
      }),
    );

    await expect(transport().send(CTX)).resolves.toMatchObject({ reference: 'uuid-1499' });
    expect(Math.max(...offsets)).toBeLessThanOrEqual(1000);
  });

  it('does not take an invoice with the same number for a credit note', async () => {
    const { deposits } = platform({ search: () => [entry('DELIVERED')] });
    const creditNote: DocumentTransportContext = {
      ...CTX,
      formatSource: {
        descriptor: {} as never,
        document: CTX.document,
        options: {
          creditNote: { correctedInvoice: { displayNumber: 'INV-2025-0009', issueDate: '2025-12-01' } },
        },
      },
    };

    await expect(transport().send(creditNote)).rejects.toThrow(/to verify/);
    expect(deposits).toHaveLength(0);
  });
});
