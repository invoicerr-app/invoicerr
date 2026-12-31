/**
 * `buildPtAtDeclarationProvider` against a REAL local HTTPS stub standing in for the AT webservice —
 * never an in-process mock of the HTTP layer, so this proves the FULL flow (mTLS handshake →
 * WS-Security header construction → HTTPS POST → response parsing → `DeclarationResult` shaping),
 * with the stub itself independently RE-DECRYPTING the Nonce/Password/Created fields server-side —
 * proving the stub checks the cryptography, not just that the client is internally consistent with
 * itself — never that AT itself accepts any of this, see `pt-at-client.ts`'s own header.
 *
 * The stub is `https`, requiring and verifying a client certificate (`requestCert: true,
 * rejectUnauthorized: true`) — since `pt-at-client.ts#buildPtAtClient` presents ITS OWN
 * `pfx`/`passphrase` on the raw TLS connection now (see that file's own "mTLS" header section), a
 * fixture PKCS#12 has to be a REAL one here too, not the placeholder base64 string this file used
 * before that wiring existed — a genuinely corrupt/placeholder archive now fails synchronously at
 * `https.request()` itself, before ever reaching this stub. The cert-building helpers themselves come
 * from `mtls-test-fixtures.ts`, shared with `pt-at-client.spec.ts`'s own mTLS suite and
 * `queue/__tests__/document-report-queue.redis.spec.ts` — see that shared file's own header for why.
 */
import { vi } from 'vitest';

import * as https from 'node:https';
import {
  createDecipheriv,
  generateKeyPairSync,
  privateDecrypt,
  constants as cryptoConstants,
} from 'node:crypto';

import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { DeclaredInvoice, DeclaredInvoiceLine } from '../declaration-provider';
import {
  buildPtAtDeclarationProvider,
  extractPtAtCredentials,
  buildPtAtInvoiceRequestFields,
  buildPtAtLineSummaries,
  PT_AT_PROVIDER_ID,
  ptAtInvoiceTypeFor,
  ptAtRateCategoryOf,
  ptAtTaxCodeFor,
  ptAtTaxExemptionCodeFor,
  PtAtUndeclarableDocumentError,
} from './pt-declaration-provider';
import { UnmappedCodeError } from '../../code-lists/lookup';
import { PtAtApiError } from './pt-at-client';
import { buildClientPfx, generateSelfSignedCert } from './mtls-test-fixtures';
import { parseXml } from '../../transports/sdi/xml-helpers';
import { firstByLocalName, textOf } from '../../xml/strict-parse';

const { publicKey: AT_PUBLIC_KEY_PEM, privateKey: AT_PRIVATE_KEY_PEM } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const CLIENT_PFX_PASSWORD = 'test-pfx-password-not-real';
const CLIENT_CERT = generateSelfSignedCert('Test Invoicerr Subutilizador');
const SERVER_CERT = generateSelfSignedCert('Test AT fatcorews Stub', { subjectAltIp: '127.0.0.1' });

const CREDENTIALS = {
  username: '222222222/1',
  password: 'S3cretPFPassw0rd!',
  authPublicKeyPem: AT_PUBLIC_KEY_PEM,
  clientCertificateBase64: buildClientPfx(CLIENT_CERT, CLIENT_PFX_PASSWORD),
  clientCertificatePassword: CLIENT_PFX_PASSWORD,
};

const FIXTURE_INVOICE: DeclaredInvoice = {
  documentId: 'doc-1',
  typeId: 'invoice',
  number: 'FT 1/1',
  issueDate: '2026-09-11',
  currency: 'EUR',
  seller: {
    name: 'Acme Lda.',
    countryCode: 'PT',
    vatNumber: 'PT222222222',
    legalId: undefined,
    address: 'Rua Principal 1',
    city: 'Lisboa',
    postalCode: '1000-001',
  },
  buyer: {
    name: 'Cliente Lda.',
    countryCode: 'PT',
    vatNumber: 'PT111111111',
    legalId: undefined,
    address: 'Avenida Central 2',
    city: 'Porto',
    postalCode: '4000-001',
  },
  lines: [
    {
      description: 'Serviço',
      quantity: 1,
      unitPrice: 100,
      vatRatePercent: 23,
      netAmount: 100,
      vatAmount: 23,
      grossAmount: 123,
    },
  ],
  netTotal: 100,
  vatTotal: 23,
  grossTotal: 123,
  // As frozen by `actions/atcud-issuance.ts`: the printed form, prefix included.
  atcud: 'ATCUD:JJCVPTS0J-1',
};

/** A credit note correcting `FIXTURE_INVOICE`, as `reporting-runner.ts` builds it (issue #501). */
const FIXTURE_CREDIT_NOTE: DeclaredInvoice = {
  ...FIXTURE_INVOICE,
  documentId: 'doc-2',
  typeId: 'credit-note',
  number: 'NC 1/1',
  issueDate: '2026-09-20',
  atcud: 'ATCUD:NCVALCODE-1',
  correctedInvoice: { number: 'FT 1/1', issueDate: '2026-09-11' },
};

interface PtAtStub {
  baseUrl: string;
  /** `SERVER_CERT.certPem` — passed as `caPem` on the config `channelCredentialsFor` builds, so
   *  `buildPtAtClient`'s own `PtAtClientOptions.ca` trusts this self-signed stub without weakening
   *  `rejectUnauthorized` (see `PtAtCredentials.caPem`'s own comment in `pt-at-client.ts`). */
  serverCertPem: string;
  close: () => Promise<void>;
  lastBody?: string;
  /** Set by the request handler once it has independently decrypted the WS-Security fields — see
   *  this file's own header. `undefined` if decryption itself failed (a real bug in the client's own
   *  construction would show up here, not just as an assertion on the outgoing XML shape). */
  lastDecrypted?: { username: string; password: string; created: string };
}

type StubScenario = 'success' | 'business-rejection' | 'auth-rejection';

function decryptField(base64: string, symmetricKey: Buffer): string {
  const decipher = createDecipheriv('aes-128-ecb', symmetricKey, null);
  return Buffer.concat([decipher.update(Buffer.from(base64, 'base64')), decipher.final()]).toString('utf8');
}

/** Same helper, same reasoning, as `pt-at-client.spec.ts#unpadPkcs1v15` — see that file's own header
 *  for why `privateDecrypt`'s own `RSA_PKCS1_PADDING` option (Node's CVE-2023-46809 mitigation blocks
 *  it, measured against a real Node 20 build via `nvm`) is replaced with `RSA_NO_PADDING` (untouched
 *  by that mitigation — no padding decision is made inside Node at all) plus this manual RFC 8017
 *  EME-PKCS1-v1_5 decode, never a weaker check. Duplicated rather than imported: this file's stub
 *  server plays AT's OWN role (decrypting what the real client sent), a genuinely different actor from
 *  `pt-at-client.spec.ts`'s own round-trip helper, matching this file's existing
 *  `decryptField`/`decryptAesField` duplication instead of introducing cross-spec test coupling. */
function unpadPkcs1v15(padded: Buffer): Buffer {
  if (padded[0] !== 0x00 || padded[1] !== 0x02) {
    throw new Error('not a valid PKCS#1 v1.5 EME block (bad leading 00 02)');
  }
  let i = 2;
  while (i < padded.length && padded[i] !== 0x00) i++;
  if (i >= padded.length) {
    throw new Error('PKCS#1 v1.5 padding never terminates with a 00 byte');
  }
  return padded.subarray(i + 1);
}

/** A real local HTTPS server standing in for the AT `fatcorews` endpoint — REQUIRES and verifies the
 *  client's own mTLS certificate (`requestCert: true, rejectUnauthorized: true`, `ca: [CLIENT_CERT]`
 *  — see this file's own header), then decrypts the WS-Security fields with the matching AT private
 *  key (mirroring what a real AT server would do with its own private half of `authPublicKeyPem`) and
 *  returns a canned `RegisterInvoiceResponse` per `scenario`. */
function startPtAtStub(scenario: StubScenario = 'success'): Promise<PtAtStub> {
  return new Promise((resolvePromise, reject) => {
    const state: { lastBody?: string; lastDecrypted?: PtAtStub['lastDecrypted'] } = {};
    const server = https.createServer(
      {
        key: SERVER_CERT.keyPem,
        cert: SERVER_CERT.certPem,
        requestCert: true,
        rejectUnauthorized: true,
        ca: [CLIENT_CERT.certPem],
      },
      (req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          state.lastBody = body;
          try {
            const { doc } = parseXml(body);
            const username = textOf(firstByLocalName(doc, 'Username')) ?? '';
            const nonceB64 = (textOf(firstByLocalName(doc, 'Nonce')) ?? '').replace(/\s+/g, '');
            const passwordB64 = textOf(firstByLocalName(doc, 'Password')) ?? '';
            const createdB64 = textOf(firstByLocalName(doc, 'Created')) ?? '';

            const symmetricKey = unpadPkcs1v15(
              privateDecrypt(
                { key: AT_PRIVATE_KEY_PEM, padding: cryptoConstants.RSA_NO_PADDING },
                Buffer.from(nonceB64, 'base64'),
              ),
            );
            state.lastDecrypted = {
              username,
              password: decryptField(passwordB64, symmetricKey),
              created: decryptField(createdB64, symmetricKey),
            };
          } catch {
            // Left undefined — a test asserting `lastDecrypted` would then fail loudly, which is the
            // point: a broken WS-Security construction must never pass silently.
          }

          res.writeHead(200, { 'content-type': 'text/xml; charset=utf-8' });
          if (scenario === 'business-rejection') {
            res.end(
              '<RegisterInvoiceResponse xmlns="http://factemi.at.min_financas.pt/documents">' +
                '<CodigoResposta>-7</CodigoResposta>' +
                '<Mensagem>Documento inválido por valores anómalos.</Mensagem>' +
                '<DataOperacao>2026-09-11T10:00:00</DataOperacao></RegisterInvoiceResponse>',
            );
            return;
          }
          if (scenario === 'auth-rejection') {
            res.end(
              '<RegisterInvoiceResponse xmlns="http://factemi.at.min_financas.pt/documents">' +
                '<CodigoResposta>99</CodigoResposta>' +
                '<Mensagem>Erro na validação da senha (Senha errada, acesso suspenso, etc.).</Mensagem>' +
                '<DataOperacao>2026-09-11T10:00:00</DataOperacao></RegisterInvoiceResponse>',
            );
            return;
          }
          res.end(
            '<RegisterInvoiceResponse xmlns="http://factemi.at.min_financas.pt/documents">' +
              '<CodigoResposta>0</CodigoResposta><Mensagem>Operação efetuada com sucesso.</Mensagem>' +
              '<DataOperacao>2026-09-11T10:00:00</DataOperacao></RegisterInvoiceResponse>',
          );
        });
      },
    );
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('AT stub did not bind'));
        return;
      }
      resolvePromise({
        baseUrl: `https://127.0.0.1:${address.port}/`,
        serverCertPem: SERVER_CERT.certPem,
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections();
            server.close(() => r());
          }),
        get lastBody() {
          return state.lastBody;
        },
        get lastDecrypted() {
          return state.lastDecrypted;
        },
      });
    });
  });
}

/** Builds the mocked `ChannelCredentialsService` a `declare()` call resolves against — `stub.baseUrl`
 *  and `stub.serverCertPem` (the latter as `caPem`, a TEST-ONLY field, see `PtAtStub`'s own comment)
 *  are what actually let this spec's own self-signed stub be reached at all. */
function channelCredentialsFor(
  stub: Pick<PtAtStub, 'baseUrl' | 'serverCertPem'>,
  overrides: Record<string, unknown> = {},
): ChannelCredentialsService {
  return {
    resolveActive: vi.fn().mockResolvedValue({
      providerId: PT_AT_PROVIDER_ID,
      channel: 'PT_AT',
      environment: 'TEST',
      isActive: true,
      config: { ...CREDENTIALS, baseUrl: stub.baseUrl, caPem: stub.serverCertPem, ...overrides },
    }),
  } as unknown as ChannelCredentialsService;
}

// The local stub is only reachable under the test hatch.
beforeEach(() => {
  vi.stubEnv('ALLOW_PRIVATE_OUTBOUND_URLS', '1');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('extractPtAtCredentials: endpoint', () => {
  it('uses the fixed AT endpoints whatever the channel configuration holds', async () => {
    vi.stubEnv('ALLOW_PRIVATE_OUTBOUND_URLS', '');
    const resolved = await channelCredentialsFor({
      baseUrl: 'https://at.example.test/',
      serverCertPem: 'configured-ca',
    }).resolveActive('company-1', PT_AT_PROVIDER_ID);

    const credentials = extractPtAtCredentials(resolved!);

    expect(credentials).not.toBeNull();
    expect(credentials?.baseUrl).toBeUndefined();
    expect(credentials?.caPem).toBeUndefined();
  });
});

describe('buildPtAtDeclarationProvider — the full WS-Security → HTTP → RegisterInvoiceResponse flow', () => {
  let stub: PtAtStub;

  afterEach(async () => {
    await stub?.close();
  });

  it('declares successfully: ACCEPTED, with a non-empty SYNTHESIZED authorityId (never mistaken for an AT-minted one)', async () => {
    stub = await startPtAtStub('success');
    const provider = buildPtAtDeclarationProvider({
      channelCredentials: channelCredentialsFor(stub),
    });

    const result = await provider.declare('company-1', FIXTURE_INVOICE);

    expect(result.statusCode).toBe('ACCEPTED');
    expect(result.authorityId.length).toBeGreaterThan(0);
    // Synthesized, not authority-minted (see pt-declaration-provider.ts's own header) — this bridge's
    // OWN prefix makes that origin unmistakable in the raw event timeline.
    expect(result.authorityId).toMatch(/^pt-at-synth:/);
    expect(result.authorityId).toContain('FT_1_1'); // the invoice's own number, sanitized
    expect(result.referenceKind).toBe('synthesized');
    expect(result.rawPayload).toEqual(expect.objectContaining({ codigoResposta: 0 }));
  });

  it('the outgoing WS-Security header genuinely round-trips: the stub independently decrypts the real password/username', async () => {
    stub = await startPtAtStub('success');
    const provider = buildPtAtDeclarationProvider({
      channelCredentials: channelCredentialsFor(stub),
    });

    await provider.declare('company-1', FIXTURE_INVOICE);

    expect(stub.lastDecrypted?.username).toBe(CREDENTIALS.username);
    expect(stub.lastDecrypted?.password).toBe(CREDENTIALS.password);
    expect(stub.lastDecrypted?.created).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/));
    expect(stub.lastBody).toContain('<doc:RegisterInvoiceRequest');
    // The seller's own NIF, WITHOUT the "PT" prefix (see stripCountryPrefix's own header).
    expect(stub.lastBody).toContain('<doc:TaxRegistrationNumber>222222222</doc:TaxRegistrationNumber>');
    expect(stub.lastBody).toContain('<doc:CustomerTaxID>111111111</doc:CustomerTaxID>');
  });

  it('a document-level rejection (CodigoResposta -7) returns REJECTED with the AT message as reason — never thrown', async () => {
    stub = await startPtAtStub('business-rejection');
    const provider = buildPtAtDeclarationProvider({
      channelCredentials: channelCredentialsFor(stub),
    });

    const result = await provider.declare('company-1', FIXTURE_INVOICE);

    expect(result.statusCode).toBe('REJECTED');
    expect(result.reason).toBe('Documento inválido por valores anómalos.');
    expect(result.authorityId.length).toBeGreaterThan(0);
    expect(result.referenceKind).toBe('synthesized');
    expect(result.rawPayload).toEqual(expect.objectContaining({ codigoResposta: -7 }));
  });

  it('an authentication-layer rejection (CodigoResposta 99) propagates as a named PtAtApiError, never a silent success', async () => {
    stub = await startPtAtStub('auth-rejection');
    const provider = buildPtAtDeclarationProvider({
      channelCredentials: channelCredentialsFor(stub),
    });

    await expect(provider.declare('company-1', FIXTURE_INVOICE)).rejects.toThrow(PtAtApiError);
    await expect(provider.declare('company-1', FIXTURE_INVOICE)).rejects.toThrow(/99/);
  });

  it('a channel config pointing baseUrl at a plain http:// address is refused before any connection — never a silent plaintext downgrade', async () => {
    stub = await startPtAtStub('success');
    const provider = buildPtAtDeclarationProvider({
      // Same host:port as the REAL, listening stub — only the scheme is swapped. If the refusal below
      // did not fire, this would actually reach it, which is exactly why asserting `stub.lastBody`
      // stayed `undefined` matters: it proves no request was ever sent, not merely that `declare()`
      // rejected for some other reason.
      channelCredentials: channelCredentialsFor(stub, {
        baseUrl: stub.baseUrl.replace('https://', 'http://'),
      }),
    });

    await expect(provider.declare('company-1', FIXTURE_INVOICE)).rejects.toThrow(
      /AT endpoint must use https:/,
    );
    expect(stub.lastBody).toBeUndefined();
  });

  it('no pt-at channel connected: declare() throws ChannelNotConnectedError, never attempts an HTTP call', async () => {
    const channelCredentials = {
      resolveActive: vi.fn().mockResolvedValue(null),
    } as unknown as ChannelCredentialsService;
    const provider = buildPtAtDeclarationProvider({ channelCredentials });

    await expect(provider.declare('company-1', FIXTURE_INVOICE)).rejects.toThrow(ChannelNotConnectedError);
  });

  it('an incomplete pt-at config (missing authPublicKeyPem) is treated the same as not connected', async () => {
    const channelCredentials = {
      resolveActive: vi.fn().mockResolvedValue({
        providerId: PT_AT_PROVIDER_ID,
        channel: 'PT_AT',
        environment: 'TEST',
        isActive: true,
        config: { username: 'x', password: 'y' },
      }),
    } as unknown as ChannelCredentialsService;
    const provider = buildPtAtDeclarationProvider({ channelCredentials });

    await expect(provider.declare('company-1', FIXTURE_INVOICE)).rejects.toThrow(ChannelNotConnectedError);
  });

  it('an incomplete pt-at config (missing the mTLS client certificate) is ALSO treated as not connected', async () => {
    const channelCredentials = {
      resolveActive: vi.fn().mockResolvedValue({
        providerId: PT_AT_PROVIDER_ID,
        channel: 'PT_AT',
        environment: 'TEST',
        isActive: true,
        config: { username: 'x', password: 'y', authPublicKeyPem: AT_PUBLIC_KEY_PEM },
      }),
    } as unknown as ChannelCredentialsService;
    const provider = buildPtAtDeclarationProvider({ channelCredentials });

    await expect(provider.declare('company-1', FIXTURE_INVOICE)).rejects.toThrow(ChannelNotConnectedError);
  });
});

// Issue #497: field 1.6.4 (InvoiceType) reads the SAF-T (PT) document type from the same table the
// ATCUD series are keyed by (numbering/atcud.ts), sourced to Portaria n.º 302/2016, field 4.1.4.8.
describe('ptAtInvoiceTypeFor (issue #497)', () => {
  it('maps the invoice to FT and the credit note to NC', () => {
    expect(ptAtInvoiceTypeFor('invoice', 'PT')).toBe('FT');
    expect(ptAtInvoiceTypeFor('credit-note', 'PT')).toBe('NC');
  });

  it('refuses a type the country file has no code for', () => {
    expect(() => ptAtInvoiceTypeFor('quote', 'PT')).toThrow(UnmappedCodeError);
  });

  it('refuses a document whose seller has no country', () => {
    const seller = { ...FIXTURE_INVOICE.seller, countryCode: undefined };
    expect(() => buildPtAtInvoiceRequestFields({ ...FIXTURE_INVOICE, seller })).toThrow(
      PtAtUndeclarableDocumentError,
    );
  });

  it('the request an invoice produces still says FT', () => {
    const fields = buildPtAtInvoiceRequestFields({ ...FIXTURE_INVOICE, typeId: 'invoice' });
    expect((fields['doc:InvoiceData'] as Record<string, unknown>)['doc:InvoiceType']).toBe('FT');
  });
});

// Issue #501: the declared payload itself, read off the wire by the same mTLS stub as above. What the
// AT receives is the only thing that matters here, so every assertion reads `stub.lastBody`.
describe('the declared payload (issue #501): the real ATCUD, and credit notes', () => {
  let stub: PtAtStub;

  afterEach(async () => {
    await stub?.close();
  });

  function field(body: string | undefined, name: string): string[] {
    const { doc } = parseXml(body ?? '<empty/>');
    const nodes = doc.getElementsByTagNameNS('*', name);
    const values: string[] = [];
    for (let i = 0; i < nodes.length; i++) values.push(nodes.item(i)?.textContent ?? '');
    return values;
  }

  it('a numbered invoice is declared with its own ATCUD, "<code>-<sequential>", never "0"', async () => {
    stub = await startPtAtStub('success');
    const provider = buildPtAtDeclarationProvider({ channelCredentials: channelCredentialsFor(stub) });

    const result = await provider.declare('company-1', FIXTURE_INVOICE);

    expect(result.statusCode).toBe('ACCEPTED');
    expect(field(stub.lastBody, 'InvoiceNo')).toEqual(['FT 1/1']);
    // Portaria n.º 195/2020, art. 3.º n.º 2: the code is "<validation code>-<sequential>"; the
    // "ATCUD:" prefix belongs to the printed mention (art. 4.º) and is not part of the field.
    expect(field(stub.lastBody, 'ATCUD')).toEqual(['JJCVPTS0J-1']);
    expect(field(stub.lastBody, 'InvoiceType')).toEqual(['FT']);
    expect(field(stub.lastBody, 'DebitCreditIndicator')).toEqual(['C']);
    expect(field(stub.lastBody, 'Reference')).toEqual([]);
  });

  it('a credit note correcting it is declared as NC, with its own ATCUD, "D" and a Reference to the invoice', async () => {
    stub = await startPtAtStub('success');
    const provider = buildPtAtDeclarationProvider({ channelCredentials: channelCredentialsFor(stub) });

    const result = await provider.declare('company-1', FIXTURE_CREDIT_NOTE);

    expect(result.statusCode).toBe('ACCEPTED');
    expect(field(stub.lastBody, 'InvoiceNo')).toEqual(['NC 1/1']);
    expect(field(stub.lastBody, 'ATCUD')).toEqual(['NCVALCODE-1']);
    expect(field(stub.lastBody, 'InvoiceType')).toEqual(['NC']);
    expect(field(stub.lastBody, 'DebitCreditIndicator')).toEqual(['D']);
    expect(field(stub.lastBody, 'Reference')).toEqual(['FT 1/1']);
    // Manual field order inside LineSummary: TaxPointDate, Reference, DebitCreditIndicator.
    expect(stub.lastBody).toMatch(
      /<doc:TaxPointDate>2026-09-20<\/doc:TaxPointDate>\s*<doc:Reference>FT 1\/1<\/doc:Reference>\s*<doc:DebitCreditIndicator>D<\/doc:DebitCreditIndicator>/,
    );
  });

  it('one LineSummary per VAT rate on a credit note, each carrying the Reference and "D"', () => {
    const fields = buildPtAtInvoiceRequestFields({
      ...FIXTURE_CREDIT_NOTE,
      lines: [
        { ...FIXTURE_CREDIT_NOTE.lines[0], vatRatePercent: 23, netAmount: 100 },
        { ...FIXTURE_CREDIT_NOTE.lines[0], vatRatePercent: 6, netAmount: 50 },
      ],
    });
    const summaries = (fields['doc:InvoiceData'] as Record<string, unknown>)['doc:LineSummary'] as Record<
      string,
      unknown
    >[];
    expect(summaries).toHaveLength(2);
    for (const summary of summaries) {
      expect(summary['doc:Reference']).toBe('FT 1/1');
      expect(summary['doc:DebitCreditIndicator']).toBe('D');
    }
  });

  it.each([
    ['null', null],
    ['absent', undefined],
    ['blank', '  '],
    ['the old placeholder "0"', '0'],
  ])('a document whose ATCUD is %s is refused, and nothing is sent to the AT', async (_label, atcud) => {
    stub = await startPtAtStub('success');
    const provider = buildPtAtDeclarationProvider({ channelCredentials: channelCredentialsFor(stub) });

    await expect(provider.declare('company-1', { ...FIXTURE_INVOICE, atcud })).rejects.toThrow(
      PtAtUndeclarableDocumentError,
    );
    await expect(provider.declare('company-1', { ...FIXTURE_INVOICE, atcud })).rejects.toThrow(
      /FT 1\/1.*no ATCUD/,
    );
    expect(stub.lastBody).toBeUndefined();
  });

  it('a credit note naming no corrected invoice is refused, and nothing is sent to the AT', async () => {
    stub = await startPtAtStub('success');
    const provider = buildPtAtDeclarationProvider({ channelCredentials: channelCredentialsFor(stub) });

    await expect(
      provider.declare('company-1', { ...FIXTURE_CREDIT_NOTE, correctedInvoice: undefined }),
    ).rejects.toThrow(/NC 1\/1.*names no corrected invoice/);
    expect(stub.lastBody).toBeUndefined();
  });

  it('an undeclarable document is refused before the credentials are even read', async () => {
    const resolveActive = vi.fn().mockResolvedValue(null);
    const provider = buildPtAtDeclarationProvider({
      channelCredentials: { resolveActive } as unknown as ChannelCredentialsService,
    });

    await expect(provider.declare('company-1', { ...FIXTURE_INVOICE, atcud: null })).rejects.toThrow(
      PtAtUndeclarableDocumentError,
    );
    expect(resolveActive).not.toHaveBeenCalled();
  });
});

describe('ptAtTaxCodeFor: field 1.6.14.7.3 from the rate category of the vatRates catalogue', () => {
  it('declares each catalogue rate under its own code', () => {
    expect(ptAtTaxCodeFor(23, 'PT')).toBe('NOR');
    expect(ptAtTaxCodeFor(13, 'PT')).toBe('INT');
    expect(ptAtTaxCodeFor(6, 'PT')).toBe('RED');
    expect(ptAtTaxCodeFor(0, 'PT')).toBe('ISE');
  });

  it('reads the category the catalogue gives a rate, undefined when it lists none', () => {
    expect(ptAtRateCategoryOf(13, 'PT')).toBe('REDUCED');
    expect(ptAtRateCategoryOf(22, 'PT')).toBeUndefined();
    expect(ptAtRateCategoryOf(null, 'PT')).toBeUndefined();
  });

  it('refuses a rate the catalogue does not list and an unresolved rate, never NOR or OUT', () => {
    expect(() => ptAtTaxCodeFor(22, 'PT')).toThrow(UnmappedCodeError);
    expect(() => ptAtTaxCodeFor(null, 'PT')).toThrow(/No code in list "ptAtTaxCode"/);
  });

  it('refuses, never defaults, for a country that declares no such table', () => {
    expect(() => ptAtTaxCodeFor(23, 'FR')).toThrow(UnmappedCodeError);
  });

  it('a plain domestic standard-rate invoice declares NOR and no exemption code', () => {
    const [summary] = buildPtAtLineSummaries(FIXTURE_INVOICE);
    expect((summary['doc:Tax'] as Record<string, unknown>)['doc:TaxCode']).toBe('NOR');
    expect(summary).not.toHaveProperty('doc:TaxExemptionCode');
  });
});

describe('ptAtTaxExemptionCodeFor: field 1.6.14.8 on every group declared at 0%', () => {
  const zeroLine = (vatCategory?: string, exemptionReason?: string): DeclaredInvoiceLine => ({
    ...FIXTURE_INVOICE.lines[0],
    vatRatePercent: 0,
    vatAmount: 0,
    grossAmount: 100,
    ...(vatCategory ? { vatCategory } : {}),
    ...(exemptionReason ? { exemptionReason } : {}),
  });

  it.each([
    ['an intra-Community supply of goods', 'K', 'VATEX-EU-IC', 'M16'],
    ['a service to a business in another member state', 'AE', 'VATEX-EU-AE', 'M40'],
    ['an export of goods', 'G', 'VATEX-EU-G', 'M05'],
    ['a small business under art. 53.º', 'E', 'IVA - regime de isenção', 'M10'],
  ])('declares %s as %s/%s under %s', (_label, category, reason, code) => {
    expect(ptAtTaxExemptionCodeFor(zeroLine(category, reason), 'PT')).toBe(code);
  });

  // Issue #1311: AE alone is not enough, each domestic reverse-charge case has its own code.
  it.each([
    ['waste-and-scrap-materials', 'M30'],
    ['construction-subcontracting', 'M31'],
    ['greenhouse-gas-and-energy-certificates', 'M32'],
    ['pt-cork-and-wood', 'M33'],
    ['pt-self-consumption-electricity', 'M34'],
    ['pt-construction-list-i-item-2-42', 'M35'],
  ])('declares the domestic reverse charge %s under %s', (domesticReverseChargeCategory, code) => {
    const line = { ...zeroLine('AE', 'VATEX-EU-AE'), domesticReverseChargeCategory };
    expect(ptAtTaxExemptionCodeFor(line, 'PT')).toBe(code);
  });

  it('declares a domestic line at the catalogue art. 9.º option under M07', () => {
    expect(ptAtTaxExemptionCodeFor(zeroLine(), 'PT')).toBe('M07');
  });

  it('refuses a service outside the Union, whose category does not say business or consumer', () => {
    expect(() => ptAtTaxExemptionCodeFor(zeroLine('O', 'VATEX-EU-O'), 'PT')).toThrow(UnmappedCodeError);
  });

  it('refuses an exemption reason the list does not name', () => {
    expect(() => ptAtTaxExemptionCodeFor(zeroLine('E', 'VAT exempt'), 'PT')).toThrow(
      /No code in list "ptAtTaxExemptionCode"/,
    );
  });

  it('gives a taxed line no exemption code', () => {
    expect(ptAtTaxExemptionCodeFor(FIXTURE_INVOICE.lines[0], 'PT')).toBeUndefined();
  });

  it('writes one LineSummary per rate and exemption code, the code after the tax', () => {
    const summaries = buildPtAtLineSummaries({
      ...FIXTURE_INVOICE,
      buyer: { ...FIXTURE_INVOICE.buyer, countryCode: 'ES', vatNumber: 'ESB12345678' },
      lines: [
        zeroLine('K', 'VATEX-EU-IC'),
        { ...zeroLine('K', 'VATEX-EU-IC'), netAmount: 50 },
        zeroLine('AE', 'VATEX-EU-AE'),
        { ...FIXTURE_INVOICE.lines[0], vatRatePercent: 6, vatAmount: 6, grossAmount: 106 },
      ],
    });
    expect(summaries).toHaveLength(3);
    expect(summaries[0]['doc:Amount']).toBe('150.00');
    expect(summaries[0]['doc:TaxExemptionCode']).toBe('M16');
    expect(summaries[1]['doc:TaxExemptionCode']).toBe('M40');
    expect(summaries[2]).not.toHaveProperty('doc:TaxExemptionCode');
    expect((summaries[2]['doc:Tax'] as Record<string, unknown>)['doc:TaxCode']).toBe('RED');
    expect(Object.keys(summaries[0]).slice(-2)).toEqual(['doc:Tax', 'doc:TaxExemptionCode']);
    expect((summaries[0]['doc:Tax'] as Record<string, unknown>)['doc:TaxCode']).toBe('ISE');
    expect((summaries[0]['doc:Tax'] as Record<string, unknown>)['doc:TaxPercentage']).toBe('0.00');
  });

  it('refuses the whole document when one 0% line has no known reason, before anything is sent', async () => {
    const resolveActive = vi.fn().mockResolvedValue(null);
    const provider = buildPtAtDeclarationProvider({
      channelCredentials: { resolveActive } as unknown as ChannelCredentialsService,
    });

    await expect(
      provider.declare('company-1', { ...FIXTURE_INVOICE, lines: [zeroLine('O', 'VATEX-EU-O')] }),
    ).rejects.toThrow(UnmappedCodeError);
    expect(resolveActive).not.toHaveBeenCalled();
  });
});
