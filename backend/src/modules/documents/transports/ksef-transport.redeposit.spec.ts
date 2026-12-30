/**
 * The real `KsefClient` over a mocked `fetch`, through the transport then the status poller: what
 * reaches KSeF when a deposit's answer is lost, and what the next attempt's 440 is read as.
 */
import { vi, type Mock } from 'vitest';

import prisma from '@/prisma/prisma.service';
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import {
  __resetKsefAccessTokenCacheForTests,
  buildKsefStatusPoller,
} from '../conformity/pollers/ksef-status-poller';
import { DocumentFormatProvider } from '../formats/format-provider';
import { buildKsefTransport } from './ksef-transport';
import { DocumentTransportContext } from './transport-registry';

vi.mock('@/lib/sleep', () => ({ sleep: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: { company: { findUnique: vi.fn() }, client: { findFirst: vi.fn() } },
}));

const mockedPrisma = prisma as unknown as { company: { findUnique: Mock }; client: { findFirst: Mock } };

const XML = '<Faktura><P_2>INV-2026-0001</P_2><P_1C>Zażółć</P_1C></Faktura>';
const ORIGINAL_KSEF_NUMBER = '5260001246-20260310-010080DD2B5E-26';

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
    displayNumber: 'INV-2026-0001',
  },
};

const channelCredentials = {
  resolveActive: vi.fn().mockResolvedValue({
    providerId: 'ksef',
    channel: 'KSEF',
    environment: 'TEST',
    isActive: true,
    config: { nip: '5260001246', ksefToken: 'token' },
  }),
} as unknown as ChannelCredentialsService;

const fa3FormatProvider: DocumentFormatProvider = {
  id: 'fa3',
  syntax: 'FA_VAT_3',
  mime: 'application/xml',
  build: vi.fn().mockResolvedValue({
    bytes: new TextEncoder().encode(XML),
    validation: { valid: true, errors: [] },
  }),
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

interface FakeKsefOptions {
  /** Answer of the FIRST deposit, given after KSeF has received it. */
  firstDepositAnswer?: () => Response | Promise<Response>;
  /** An invoice KSeF already holds under the same number. */
  alreadyHeld?: string;
  readOriginal?: () => Response;
  extensions?: Record<string, string>;
}

/** Keeps the first invoice received under the number and refuses every later one with 440. */
function fakeKsef(options: FakeKsefOptions = {}) {
  const deposits: string[] = [];
  const calls: string[] = [];
  let held = options.alreadyHeld;
  let original: number | undefined = held ? 0 : undefined;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname.replace(/^\/v2/, '');
      const call = `${init.method} ${path}`;
      calls.push(call);

      if (call === 'POST /auth/challenge') return json({ challenge: 'c', timestampMs: 1 });
      if (call === 'POST /auth/ksef-token') {
        return json({ referenceNumber: 'auth', authenticationToken: { token: 't' } });
      }
      if (call === 'GET /auth/auth') return json({ status: { code: 200, description: 'OK' } });
      if (call === 'POST /auth/token/redeem') return json({ accessToken: { token: 'access' } });
      if (call === 'POST /sessions/online') return json({ referenceNumber: 'session' });
      if (call === 'POST /sessions/online/session/invoices') {
        deposits.push(JSON.parse(String(init.body)).invoiceHash);
        const rank = deposits.length;
        held ??= XML;
        original ??= rank;
        if (rank === 1 && options.firstDepositAnswer) return options.firstDepositAnswer();
        return json({ referenceNumber: `invoice-${rank}` }, 202);
      }
      if (call === 'POST /sessions/online/session/close') return json({});
      const status = /^GET \/sessions\/session\/invoices\/invoice-(\d+)$/.exec(call);
      if (status) {
        const rank = Number(status[1]);
        return json({
          invoiceHash: deposits[rank - 1],
          status:
            rank === original
              ? { code: 200, description: 'Sukces' }
              : {
                  code: 440,
                  description: 'Duplikat faktury',
                  extensions: options.extensions ?? { originalKsefNumber: ORIGINAL_KSEF_NUMBER },
                },
        });
      }
      if (call === `GET /invoices/ksef/${ORIGINAL_KSEF_NUMBER}`) {
        return (
          options.readOriginal?.() ?? new Response(held, { headers: { 'content-type': 'application/xml' } })
        );
      }
      throw new Error(`Unexpected call: ${call}`);
    }),
  );
  return { deposits, calls };
}

const transport = () => buildKsefTransport({ channelCredentials, fa3FormatProvider });
const poller = () => buildKsefStatusPoller({ channelCredentials });

async function sendAndPoll() {
  const { reference } = await transport().send(CTX);
  return poller().poll('company-1', reference as string);
}

describe('KSeF deposit whose answer is lost', () => {
  beforeEach(() => {
    __resetKsefAccessTokenCacheForTests();
    const party = { address: 'ul. Testowa 1', city: 'Warszawa', postalCode: '00-001', country: 'Poland' };
    mockedPrisma.company.findUnique.mockResolvedValue({
      id: 'company-1',
      name: 'Seller',
      partyIdentifiers: [{ scheme: 'VAT', value: 'PL5260001246' }],
      ...party,
    });
    mockedPrisma.client.findFirst.mockResolvedValue({ id: 'client-1', name: 'Buyer', ...party });
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['the connection drops after reception', () => Promise.reject(new Error('socket hang up'))],
    ['KSeF answers 500', () => json({ message: 'boom' }, 500)],
    [
      'the answer is unreadable',
      () => new Response('{"ref', { status: 202, headers: { 'content-type': 'application/json' } }),
    ],
  ])('posts once per attempt when %s, then reads the 440 as accepted', async (_name, answer) => {
    const { deposits } = fakeKsef({ firstDepositAnswer: answer });

    await expect(transport().send(CTX)).rejects.toThrow(/KSeF/);
    expect(deposits).toHaveLength(1);

    const [event] = await sendAndPoll();
    expect(deposits).toHaveLength(2);
    expect(event.statusCode).toBe('pl:200');
    expect(event.reason).toBeUndefined();
    expect(event.rawPayload).toMatchObject({ ksefNumber: ORIGINAL_KSEF_NUMBER });
    expect(poller().isRejection?.(event.statusCode)).toBe(false);
  });

  it('keeps the 440 as a rejection when KSeF holds a different invoice under the number', async () => {
    fakeKsef({ alreadyHeld: '<Faktura>another one</Faktura>' });

    const [event] = await sendAndPoll();

    expect(event.statusCode).toBe('pl:440');
    expect(event.reason).toContain('different invoice');
    expect(poller().isRejection?.(event.statusCode)).toBe(true);
  });

  it.each<[string, FakeKsefOptions]>([
    ['the original cannot be read', { readOriginal: () => json({ message: 'no' }, 403) }],
    ['the original comes back empty', { readOriginal: () => new Response('') }],
    ['KSeF does not name the original', { extensions: {} }],
  ])('asks to verify, neither accepted nor rejected, when %s', async (_name, options) => {
    fakeKsef({ alreadyHeld: XML, ...options });

    const [event] = await sendAndPoll();

    expect(event.statusCode).toBe('pl:440-unverified');
    expect(event.reason).toContain('Check it in KSeF');
    expect(poller().isTerminal(event.statusCode)).toBe(false);
    expect(poller().isRejection?.(event.statusCode)).toBe(false);
  });

  it('still retries the calls around the deposit', async () => {
    const { calls } = fakeKsef();
    const fake = globalThis.fetch;
    let failed = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit) => {
        if (!failed && input.endsWith('/auth/challenge')) {
          failed = true;
          return json({}, 503);
        }
        return fake(input, init);
      }),
    );

    await expect(transport().send(CTX)).resolves.toMatchObject({ reference: 'session|invoice-1' });
    expect(calls).toContain('POST /auth/challenge');
  });
});
