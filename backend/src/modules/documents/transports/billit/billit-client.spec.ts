/**
 * `BillitClient` against a stubbed `fetch`. The REAL round-trip is `billit.live.spec.ts`'s job
 * (gated on sandbox credentials - see that file's own header). What this proves instead is the wire
 * contract the live run cannot re-check on every CI run: that BOTH headers are sent on every call,
 * that the UBL travels inside the JSON `XML` field, and that every "Billit did not really accept
 * this" shape becomes a loud failure rather than a quiet empty identifier.
 *
 * The response bodies asserted against here are the shapes actually observed against the sandbox on
 * 2026-09-24 (a business refusal comes back as `{"errors":[{"Code":..,"Description":..}]}`, a bare
 * integer is what `POST /orders` answers with), not invented ones.
 */
import { vi } from 'vitest';

import { BillitApiError, BillitClient, extractInboxItemId, isBillitKeyConflict } from './billit-client';
import { billitIdempotencyKey } from './billit-idempotency';

const CREDENTIALS = {
  baseUrl: 'https://api.sandbox.billit.be/v1',
  apiKey: 'key-1',
  partyId: '1234567',
};

function stubFetch(status: number, body: string) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('extractInboxItemId', () => {
  it('reads the documented `InboxItemID` key, whatever its casing and whether it is a number', () => {
    expect(extractInboxItemId({ InboxItemID: 3327952 })).toBe('3327952');
    expect(extractInboxItemId({ inboxItemId: '3327952' })).toBe('3327952');
  });

  it('accepts a bare identifier, which is how Billit answers some of its own POST endpoints', () => {
    expect(extractInboxItemId(3327952)).toBe('3327952');
    expect(extractInboxItemId('3327952')).toBe('3327952');
  });

  it('yields an EMPTY string for anything it cannot honestly read as an identifier', () => {
    expect(extractInboxItemId(null)).toBe('');
    expect(extractInboxItemId({})).toBe('');
    expect(extractInboxItemId({ SomethingElse: 1 })).toBe('');
    expect(extractInboxItemId({ InboxItemID: null })).toBe('');
  });
});

describe('BillitClient', () => {
  // The outbound-URL guard short-circuits before any DNS lookup with this set, so the wire-contract
  // tests below never touch the network. The guard itself is exercised with it OFF further down.
  let previousAllowPrivate: string | undefined;
  beforeEach(() => {
    previousAllowPrivate = process.env.ALLOW_PRIVATE_OUTBOUND_URLS;
    process.env.ALLOW_PRIVATE_OUTBOUND_URLS = '1';
  });

  afterEach(() => {
    if (previousAllowPrivate === undefined) delete process.env.ALLOW_PRIVATE_OUTBOUND_URLS;
    else process.env.ALLOW_PRIVATE_OUTBOUND_URLS = previousAllowPrivate;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe('outbound-URL guard on the tenant-supplied baseUrl', () => {
    it.each([
      'http://127.0.0.1:8080/v1',
      'http://169.254.169.254/latest',
      'http://10.0.0.5/v1',
      'http://[::1]/v1',
      'http://localhost/v1',
    ])('refuses %s before any request is made, with a generic message', async (baseUrl) => {
      process.env.ALLOW_PRIVATE_OUTBOUND_URLS = '0';
      const fetchMock = stubFetch(200, '{"InboxItemID":1}');
      const client = new BillitClient({ ...CREDENTIALS, baseUrl });

      const send = client.sendPeppolXml('<Invoice/>', 'key1');
      await expect(send).rejects.toThrow(BillitApiError);
      await expect(send).rejects.toThrow('Billit baseUrl failed outbound-URL validation.');
      await expect(client.getParticipantInformation('0208:0563846944')).rejects.toThrow(
        'Billit baseUrl failed outbound-URL validation.',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('never follows a redirect and pins the connection to the address the guard checked', async () => {
      const fetchMock = stubFetch(200, '{"InboxItemID":1}');
      await new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice/>', 'key1');
      await new BillitClient(CREDENTIALS).getParticipantInformation('0208:0563846944').catch(() => undefined);

      for (const [, init] of fetchMock.mock.calls) {
        expect(init.redirect).toBe('manual');
        expect('dispatcher' in init).toBe(true);
      }
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('reports a redirect without echoing its body', async () => {
      stubFetch(302, 'internal-secret-page');
      const send = new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice/>', 'key1');
      await expect(send).rejects.toThrow(/HTTP 302/);
      await expect(send).rejects.not.toThrow(/internal-secret-page/);
    });
  });

  describe('idempotency', () => {
    it.each([
      ['a Peppol deposit', (client: BillitClient) => client.sendPeppolXml('<Invoice/>', 'abc123')],
      ['an order', (client: BillitClient) => client.postOrder({}, 'abc123')],
      [
        'a payment',
        (client: BillitClient) => client.postOrderPayment('55', { Amount: 1, Date: '2026-07-14' }, 'abc123'),
      ],
    ])('sends the key and version 2 with %s, and tells a 409 apart', async (_, write) => {
      const fetchMock = stubFetch(409, '{"errors":[{"Code":"Idempotent token already exists"}]}');

      const error = await write(new BillitClient(CREDENTIALS)).catch((e: unknown) => e);

      expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
        'Idempotency-Key': 'abc123',
        'Idempotency-Version': '2',
      });
      expect(isBillitKeyConflict(error)).toBe(true);
    });

    it('derives one alphanumeric key per document or payment, stable across attempts', () => {
      const key = billitIdempotencyKey('peppol', 'doc-1');
      expect(key).toMatch(/^[a-f0-9]{32}$/);
      expect(billitIdempotencyKey('peppol', 'doc-1')).toBe(key);
      expect(billitIdempotencyKey('peppol', 'doc-2')).not.toBe(key);
      expect(billitIdempotencyKey('order', 'doc-1')).not.toBe(key);
    });
  });

  describe('sendPeppolXml', () => {
    it('posts the UBL in the JSON `XML` field, with BOTH the apikey and partyID headers', async () => {
      const fetchMock = stubFetch(200, '{"InboxItemID":3327952}');
      const result = await new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice>x</Invoice>', 'key1');

      expect(result.inboxItemId).toBe('3327952');
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.sandbox.billit.be/v1/peppol/sendxml');
      expect(init.method).toBe('POST');
      expect(init.headers).toMatchObject({ apikey: 'key-1', partyID: '1234567' });
      expect(JSON.parse(init.body)).toEqual({ XML: '<Invoice>x</Invoice>' });
    });

    it('turns a business refusal into a BillitApiError carrying the status and, when present, the code', async () => {
      stubFetch(
        400,
        '{"errors":[{"Code":"TheCustomerDoesNotSupportPeppolForType_0_","Description":"The customer does not support Peppol for type Invoice"}]}',
      );
      await expect(new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice/>', 'key1')).rejects.toThrow(
        BillitApiError,
      );
      await expect(new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice/>', 'key1')).rejects.toThrow(
        /HTTP 400 \(TheCustomerDoesNotSupportPeppolForType_0_\): The customer does not support Peppol/,
      );
    });

    // A document breaking the same Peppol rule in two places comes back with ONE ENTRY PER XML
    // LOCATION - observed live 2026-09-24. Keeping only the first would hide half the reason the
    // deposit was refused, which is exactly what the seller needs in order to fix it.
    it('keeps EVERY entry of a multi-error refusal, never just the first', async () => {
      stubFetch(
        400,
        '{"errors":[' +
          '{"Code":"GenericError","Description":"Validation error: [PEPPOL-COMMON-R043] at Party.EndpointID"},' +
          '{"Code":"GenericError","Description":"Validation error: [PEPPOL-COMMON-R043] at PartyLegalEntity.CompanyID"}]}',
      );
      await expect(new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice/>', 'key1')).rejects.toThrow(
        /Party\.EndpointID \| .*PartyLegalEntity\.CompanyID/,
      );
    });

    // A gateway-level failure answers with an HTML error page, not JSON - observed live against an
    // unknown path. Parsing must never turn "Billit refused this" into an opaque JSON parse error.
    it('survives a non-JSON error body and still fails loudly', async () => {
      stubFetch(404, '<html><body>404 - File or directory not found.</body></html>');
      await expect(new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice/>', 'key1')).rejects.toThrow(
        /HTTP 404/,
      );
    });

    // Never a silent success: the transport turns an empty identifier into a failed deposit, and it
    // can only do that if the client reports it honestly rather than inventing one.
    it('reports an EMPTY identifier rather than inventing one when the body carries none', async () => {
      stubFetch(200, '{"Something":"else"}');
      const result = await new BillitClient(CREDENTIALS).sendPeppolXml('<Invoice/>', 'key1');
      expect(result.inboxItemId).toBe('');
    });
  });

  describe('getParticipantInformation', () => {
    it('reads the registration verdict and the document types back', async () => {
      const fetchMock = stubFetch(
        200,
        '{"Registered":true,"Identifier":"0208:0563846944","DocumentTypes":["BISv3Invoice","MLR"],"ServiceDetails":[]}',
      );
      const info = await new BillitClient(CREDENTIALS).getParticipantInformation('0208:0563846944');

      expect(info.registered).toBe(true);
      expect(info.documentTypes).toContain('BISv3Invoice');
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://api.sandbox.billit.be/v1/peppol/participantInformation/0208%3A0563846944',
      );
    });

    it('reports an unregistered participant as such, never as an error', async () => {
      stubFetch(200, '{"Registered":false,"Identifier":"0208:0437295999","DocumentTypes":[]}');
      const info = await new BillitClient(CREDENTIALS).getParticipantInformation('0208:0437295999');
      expect(info.registered).toBe(false);
      expect(info.documentTypes).toEqual([]);
    });
  });

  describe('e-reporting calls', () => {
    it('posts an order and reads the bare integer id, with both headers', async () => {
      const fetchMock = stubFetch(200, '2683999');
      const answer = await new BillitClient(CREDENTIALS).postOrder({ OrderNumber: 'A-1' }, 'key1');

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.sandbox.billit.be/v1/orders');
      expect(init.method).toBe('POST');
      expect(init.headers).toMatchObject({ apikey: 'key-1', partyID: '1234567' });
      expect(JSON.parse(init.body)).toEqual({ OrderNumber: 'A-1' });
      expect(answer).toBe(2683999);
    });

    it('filters orders by number with the quote escaped', async () => {
      const fetchMock = stubFetch(200, '[]');
      await new BillitClient(CREDENTIALS).findOrdersByNumber("A'1");

      const [url, init] = fetchMock.mock.calls[0];
      expect(init.method).toBe('GET');
      const expected = "https://api.sandbox.billit.be/v1/orders?$filter=OrderNumber eq 'A''1'";
      expect(decodeURIComponent(url)).toBe(expected);
    });

    it('posts a payment on the order', async () => {
      const fetchMock = stubFetch(200, '');
      await new BillitClient(CREDENTIALS).postOrderPayment('55', { Amount: 0.4, Date: '2026-07-14' }, 'key1');

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.sandbox.billit.be/v1/orders/55/payments');
      expect(JSON.parse(init.body)).toEqual({ Amount: 0.4, Date: '2026-07-14' });
    });

    it('turns a refusal into a BillitApiError', async () => {
      stubFetch(400, '{"errors":[{"Code":"GenericError","Description":"bad"}]}');
      await expect(new BillitClient(CREDENTIALS).postOrder({}, 'key1')).rejects.toThrow(BillitApiError);
    });
  });
});
