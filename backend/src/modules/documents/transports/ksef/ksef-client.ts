/**
 * KSeF 2.0 client — typed methods for the Polish Krajowy System e-Faktur API.
 *
 * Base URLs (from CIRFMF/ksef-api v2.6.1 OpenAPI spec):
 *   TEST: https://api-test.ksef.mf.gov.pl/v2
 *   PROD: https://api.ksef.mf.gov.pl/v2
 *
 * Authentication flow:
 *   1. POST /auth/challenge  → challenge + timestamp
 *   2. POST /auth/ksef-token → authenticationToken + referenceNumber
 *   3. GET  /auth/{ref}      → poll until status.code === 200
 *   4. POST /auth/token/redeem → accessToken + refreshToken (one-time!)
 *
 * Online session flow:
 *   5. POST /sessions/online → session referenceNumber
 *   6. POST /sessions/online/{ref}/invoices → invoice referenceNumber
 *   7. POST /sessions/online/{ref}/close → triggers UPO generation
 *
 * Status flow:
 *   8. GET /sessions/{sRef}/invoices/{iRef} → invoice status + ksefNumber
 *
 * REPRISED VERBATIM (byte-for-byte, this file and its spec) from git tag `avant-refonte-documents`
 * (`compliance/providers/transmission/ksef/ksef-client.ts`). This is
 * the exact client that reached CLEARED against ksef-test.mf.gov.pl on 2026-06-28; only its CALLER
 * changed (`../ksef-transport.ts` — the old `ksef-transmission.ts` orchestrator, a
 * `TransmissionProvider` for the removed compliance engine, is NOT reprised, see that file's own
 * header).
 */
import {
  encryptKsefToken,
  encryptSymmetricKey,
  encryptXmlContent,
  sha256base64,
  SessionKey,
} from './ksef-crypto';

// ---------------------------------------------------------------------------
// Types (aligned to live OpenAPI spec at api-test.ksef.mf.gov.pl/v2)
// ---------------------------------------------------------------------------

export type KsefEnvironment = 'test' | 'prod';

const BASE_URLS: Record<KsefEnvironment, string> = {
  test: 'https://api-test.ksef.mf.gov.pl/v2',
  prod: 'https://api.ksef.mf.gov.pl/v2',
};

/** `KSEF_TEST_API_URL` lets the e2e suite point the TEST environment at a local fake; production is never repointable. */
function baseUrlFor(environment: KsefEnvironment): string {
  if (environment === 'test') return process.env.KSEF_TEST_API_URL?.trim() || BASE_URLS.test;
  return BASE_URLS[environment];
}

export interface AuthChallengeResponse {
  challenge: string;
  timestamp: string;
  timestampMs: number;
  clientIp: string;
}

export interface AuthKsefTokenResponse {
  referenceNumber: string;
  authenticationToken: { token: string; validUntil: string };
}

export interface AuthStatusResponse {
  startDate: string;
  authenticationMethod: string;
  authenticationMethodInfo?: { category: string; code: string; displayName: string } | null;
  status: { code: number; description: string; details?: string[] | null };
  isTokenRedeemed?: boolean | null;
  lastTokenRefreshDate?: string | null;
  refreshTokenValidUntil?: string | null;
}

export interface AuthRedeemResponse {
  accessToken: { token: string; validUntil: string };
  refreshToken: { token: string; validUntil: string };
}

export interface OpenSessionResponse {
  referenceNumber: string;
  validUntil: string;
}

/**
 * The ONE `FormCode` this client ever opens an online session under — copied verbatim from the
 * vendored schema's own FIXED attributes (`formats/vendored/pl/schemat_FA3.xsd`:
 * `kodSystemowy="FA (3)"`, `wersjaSchemy="1-0E"`), never hand-retyped a second time next to
 * `openOnlineSession` below. `formats/national/fa3-provider.ts` is the only invoice-body builder this
 * transport ever calls (`../ksef-transport.ts`), so this is not a per-call parameter: there is exactly
 * one FA version in play, and the session this client opens must always name that same one.
 */
export const FA3_FORM_CODE = { systemCode: 'FA (3)', schemaVersion: '1-0E', value: 'FA' } as const;

export interface SendInvoiceResponse {
  referenceNumber: string;
}

export interface SessionStatusResponse {
  status: { code: number; description: string; details?: string[] | null };
  dateCreated: string;
  dateUpdated: string;
  validUntil?: string | null;
  upo?: {
    pages: { referenceNumber: string; downloadUrl: string; downloadUrlExpirationDate: string }[];
  } | null;
  invoiceCount?: number | null;
  successfulInvoiceCount?: number | null;
  failedInvoiceCount?: number | null;
}

export interface InvoiceStatusResponse {
  ordinalNumber: number;
  invoiceNumber?: string | null;
  ksefNumber?: string | null;
  referenceNumber: string;
  invoiceHash: string;
  invoicingDate: string;
  status: {
    code: number;
    description: string;
    details?: string[] | null;
    extensions?: {
      originalSessionReferenceNumber?: string | null;
      originalKsefNumber?: string | null;
    } | null;
  };
  acquisitionDate?: string | null;
  permanentStorageDate?: string | null;
  upoDownloadUrl?: string | null;
  upoDownloadUrlExpirationDate?: string | null;
  invoicingMode?: string | null;
  invoiceFileName?: string | null;
}

export interface PublicKeyCertificate {
  certificate: string; // Base64 DER
  certificateId: string;
  publicKeyId: string;
  validFrom: string;
  validTo: string;
  usage: ('KsefTokenEncryption' | 'SymmetricKeyEncryption')[];
}

export interface KsefError {
  status: number;
  body: unknown;
}

// ---------------------------------------------------------------------------
// Invoice query / download (M-6 / F-15 — purchase-invoice reception)
//
// Shapes below are transcribed from the real KSeF 2.0 OpenAPI spec
// (github.com/CIRFMF/ksef-api open-api.json, paths `/invoices/query/metadata` and
// `/invoices/ksef/{ksefNumber}`) — not invented. `Subject2` = the polled company acting as
// BUYER (nabywca); `Subject1` = seller. Both endpoints require the `InvoiceRead` permission,
// which a KSeF token minted for a NIP grants by default alongside send permissions.
// ---------------------------------------------------------------------------

/** Which party (relative to the querying NIP) the search is scoped to. */
export type InvoiceQuerySubjectType = 'Subject1' | 'Subject2' | 'Subject3' | 'SubjectAuthorized';

/** Which date field `dateRange` filters on. PermanentStorage is KSeF's recommended field for
 * incremental polling — stable, not subject to async-processing reordering. */
export type InvoiceQueryDateType = 'Issue' | 'Invoicing' | 'PermanentStorage';

export interface InvoiceQueryDateRange {
  dateType: InvoiceQueryDateType;
  /** ISO-8601 date-time. */
  from: string;
  /** ISO-8601 date-time. Defaults to "now" server-side when omitted. */
  to?: string;
}

export interface InvoiceQueryFilters {
  subjectType: InvoiceQuerySubjectType;
  dateRange: InvoiceQueryDateRange;
  ksefNumber?: string;
  invoiceNumber?: string;
  sellerNip?: string;
  currencyCodes?: string[];
  invoicingMode?: 'Online' | 'Offline';
  formType?: 'FA' | 'PEF' | 'FA_RR';
  invoiceTypes?: string[];
  hasAttachment?: boolean;
}

export interface InvoiceQueryPagination {
  pageOffset?: number;
  pageSize?: number;
  sortOrder?: 'Asc' | 'Desc';
}

export interface InvoiceMetadataIdentifier {
  type: 'Nip' | 'VatUe' | 'Other' | 'None';
  value?: string;
}

export interface InvoiceMetadataSeller {
  nip: string;
  name?: string;
}

export interface InvoiceMetadataBuyer {
  identifier: InvoiceMetadataIdentifier;
  name?: string;
}

export interface InvoiceFormCode {
  systemCode: string; // e.g. "FA (2)" | "FA (3)"
  schemaVersion: string; // e.g. "1-0E"
  value: string; // "FA"
}

/** One row of `POST /invoices/query/metadata`'s `invoices[]` array. */
export interface InvoiceMetadata {
  ksefNumber: string;
  invoiceNumber: string;
  issueDate: string; // "YYYY-MM-DD"
  invoicingDate: string;
  acquisitionDate: string;
  permanentStorageDate: string;
  seller: InvoiceMetadataSeller;
  buyer: InvoiceMetadataBuyer;
  netAmount: number;
  grossAmount: number;
  vatAmount: number;
  currency: string;
  invoicingMode: string;
  invoiceType: string;
  formCode: InvoiceFormCode;
  isSelfInvoicing: boolean;
  hasAttachment: boolean;
  invoiceHash: string;
  thirdSubjects?: unknown[];
}

export interface QueryInvoicesMetadataResponse {
  hasMore: boolean;
  isTruncated: boolean;
  permanentStorageHwmDate?: string | null;
  invoices: InvoiceMetadata[];
}

// ---------------------------------------------------------------------------
// HTTP port — injectable for testing
// ---------------------------------------------------------------------------

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** `false` makes the call single-attempt: for a write that must not reach KSeF twice. */
  retry?: boolean;
}

export interface HttpResponse {
  status: number;
  body: unknown;
}

/** Minimal HTTP client port. Implementations: fetch-based, test mock, etc. */
export interface KsefHttpClient {
  request(req: HttpRequest): Promise<HttpResponse>;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface KsefClientConfig {
  environment: KsefEnvironment;
  /** NIP (tax identification number), digits only, no PL prefix. */
  nip: string;
  /** Long-lived KSeF token (stored encrypted in CompanyChannelConfig). */
  ksefToken: string;
  /** PEM-encoded public key for KSeF token encryption (KsefTokenEncryption usage). */
  tokenEncryptionKeyPem: string;
  /** PEM-encoded public key for symmetric key encryption (SymmetricKeyEncryption usage). */
  symmetricKeyPem: string;
}

export class KsefClient {
  private readonly baseUrl: string;
  private readonly nip: string;
  private readonly ksefToken: string;
  private readonly tokenKeyPem: string;
  private readonly symKeyPem: string;
  private readonly http: KsefHttpClient;

  constructor(http: KsefHttpClient, config: KsefClientConfig) {
    this.baseUrl = baseUrlFor(config.environment);
    this.nip = config.nip;
    this.ksefToken = config.ksefToken;
    this.tokenKeyPem = config.tokenEncryptionKeyPem;
    this.symKeyPem = config.symmetricKeyPem;
    this.http = http;
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private async post<T>(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    retry?: boolean,
  ): Promise<T> {
    const res = await this.http.request({ method: 'POST', path: this.baseUrl + path, body, headers, retry });
    if (res.status >= 400) throw ksefError(res);
    return res.body as T;
  }

  private async get<T>(path: string, bearerToken: string): Promise<T> {
    const res = await this.http.request({
      method: 'GET',
      path: this.baseUrl + path,
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (res.status >= 400) throw ksefError(res);
    return res.body as T;
  }

  // ── auth flow ──────────────────────────────────────────────────────────────

  /** Step 1: Get a challenge (no auth required). */
  async authChallenge(): Promise<AuthChallengeResponse> {
    return this.post<AuthChallengeResponse>('/auth/challenge');
  }

  /**
   * Step 2: Authenticate with KSeF token.
   * The token is encrypted: RSA-OAEP-SHA256("{token}|{timestampMs}", KsefTokenEncryptionKey).
   */
  async authKsefToken(challenge: string, timestampMs: number): Promise<AuthKsefTokenResponse> {
    const encryptedToken = encryptKsefToken(this.ksefToken, timestampMs, this.tokenKeyPem);
    return this.post<AuthKsefTokenResponse>('/auth/ksef-token', {
      challenge,
      contextIdentifier: { type: 'Nip', value: this.nip },
      encryptedToken,
    });
  }

  /** Step 3: Poll auth status. Status code 200 = success. */
  async authStatus(ref: string, authenticationToken: string): Promise<AuthStatusResponse> {
    return this.get<AuthStatusResponse>(`/auth/${ref}`, authenticationToken);
  }

  /** Step 4: Redeem tokens (one-time!). Returns access + refresh tokens. */
  async authRedeem(authenticationToken: string): Promise<AuthRedeemResponse> {
    return this.post<AuthRedeemResponse>('/auth/token/redeem', undefined, {
      Authorization: `Bearer ${authenticationToken}`,
    });
  }

  // ── online session ─────────────────────────────────────────────────────────

  /**
   * Open an online session for FA(3) invoice submission. `FA3_FORM_CODE` below MUST match the
   * `KodFormularza` the invoice body itself declares (`formats/national/fa3-provider.ts`'s own
   * `Naglowek.KodFormularza`) — KSeF opens the session under whatever version this call names, then
   * validates the deposited XML against THAT version's schema, so a mismatch here is invisible at
   * submission time (KSeF's own accept is synchronous; the schema mismatch only surfaces on the
   * ASYNCHRONOUS validation pass, by which point `send()` has already returned success and the
   * document has already been recorded and archived as delivered — see `actions/async-send.ts`'s own
   * header on why a transport must never report success before it actually knows the outcome). This
   * used to open every session as `FA (2)` — the schema this codebase's own FA3 builder was RETIRED
   * from — verified against the vendored schema itself
   * (`formats/vendored/pl/schemat_FA3.xsd`'s own `kodSystemowy`/`wersjaSchemy` fixed attributes) rather
   * than against a second copy of the same literal typed out independently.
   */
  async openOnlineSession(accessToken: string, sessionKey: SessionKey): Promise<OpenSessionResponse> {
    // The SAME session key must encrypt every invoice sent in this session, so it is supplied
    // by the caller (not generated here) and reused in sendInvoice().
    const encryptedSymmetricKey = encryptSymmetricKey(sessionKey.aesKey, this.symKeyPem);

    const session = await this.post<OpenSessionResponse>(
      '/sessions/online',
      {
        formCode: FA3_FORM_CODE,
        encryption: {
          encryptedSymmetricKey,
          initializationVector: sessionKey.iv.toString('base64'),
        },
      },
      { Authorization: `Bearer ${accessToken}` },
    );

    return session;
  }

  /**
   * Send an invoice within an online session.
   * Returns the invoice reference number.
   */
  async sendInvoice(
    sessionRef: string,
    accessToken: string,
    xmlContent: string,
    sessionKey: SessionKey,
  ): Promise<SendInvoiceResponse> {
    const encryptedContent = encryptXmlContent(xmlContent, sessionKey.aesKey, sessionKey.iv);
    const invoiceHash = sha256base64(xmlContent);
    const encryptedHash = sha256base64(Buffer.from(encryptedContent, 'base64'));

    return this.post<SendInvoiceResponse>(
      `/sessions/online/${sessionRef}/invoices`,
      {
        invoiceHash,
        invoiceSize: Buffer.byteLength(xmlContent, 'utf8'),
        encryptedInvoiceHash: encryptedHash,
        encryptedInvoiceSize: Buffer.byteLength(encryptedContent, 'base64'),
        encryptedInvoiceContent: encryptedContent,
      },
      { Authorization: `Bearer ${accessToken}` },
      false,
    );
  }

  /** Close an online session. Triggers UPO generation. */
  async closeSession(sessionRef: string, accessToken: string): Promise<void> {
    const res = await this.http.request({
      method: 'POST',
      path: this.baseUrl + `/sessions/online/${sessionRef}/close`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status >= 400) throw ksefError(res);
  }

  // ── status / UPO ───────────────────────────────────────────────────────────

  /** Get invoice status within a session. */
  async invoiceStatus(
    sessionRef: string,
    invoiceRef: string,
    accessToken: string,
  ): Promise<InvoiceStatusResponse> {
    return this.get<InvoiceStatusResponse>(`/sessions/${sessionRef}/invoices/${invoiceRef}`, accessToken);
  }

  /** Get session status (including UPO pages when available). */
  async sessionStatus(sessionRef: string, accessToken: string): Promise<SessionStatusResponse> {
    return this.get<SessionStatusResponse>(`/sessions/${sessionRef}`, accessToken);
  }

  // ── public keys ────────────────────────────────────────────────────────────

  /** Fetch MF public key certificates (no auth required). */
  async publicKeyCertificates(): Promise<PublicKeyCertificate[]> {
    const res = await this.http.request({
      method: 'GET',
      path: this.baseUrl + '/security/public-key-certificates',
    });
    if (res.status >= 400) throw ksefError(res);
    return res.body as PublicKeyCertificate[];
  }

  // ── invoice query / download (M-6 / F-15 — purchase-invoice reception) ──────

  /**
   * `POST /invoices/query/metadata` — list invoice metadata matching `filters`. Callers polling
   * for PURCHASE invoices (i.e. the authenticated NIP is the buyer) must pass
   * `subjectType: 'Subject2'`. Requires the `InvoiceRead` permission (granted by default to a
   * KSeF token minted for the NIP).
   *
   * Rate-limited by KSeF at 8 req/s, 16/min, 20/hour — callers should poll on a coarse interval
   * (e.g. hourly) with an overlapping lookback window, not on every tick.
   */
  async queryInvoicesMetadata(
    accessToken: string,
    filters: InvoiceQueryFilters,
    pagination?: InvoiceQueryPagination,
  ): Promise<QueryInvoicesMetadataResponse> {
    const params = new URLSearchParams();
    if (pagination?.pageOffset !== undefined) params.set('pageOffset', String(pagination.pageOffset));
    if (pagination?.pageSize !== undefined) params.set('pageSize', String(pagination.pageSize));
    if (pagination?.sortOrder) params.set('sortOrder', pagination.sortOrder);
    const qs = params.toString();

    return this.post<QueryInvoicesMetadataResponse>(
      `/invoices/query/metadata${qs ? `?${qs}` : ''}`,
      filters,
      { Authorization: `Bearer ${accessToken}` },
    );
  }

  /**
   * `GET /invoices/ksef/{ksefNumber}` — download the invoice's canonical XML (FA(2)/FA(3)).
   * The API returns `application/xml` (a raw XML document, not a JSON envelope) — the response
   * body is the XML string verbatim. Requires the `InvoiceRead` permission.
   */
  async getInvoiceByKsefNumber(accessToken: string, ksefNumber: string): Promise<string> {
    const res = await this.http.request({
      method: 'GET',
      path: this.baseUrl + `/invoices/ksef/${encodeURIComponent(ksefNumber)}`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status >= 400) throw ksefError(res);
    return String(res.body ?? '');
  }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function ksefError(res: HttpResponse): KsefError {
  let bodyStr: string;
  try {
    bodyStr = typeof res.body === 'string' ? res.body : JSON.stringify(res.body);
  } catch {
    bodyStr = String(res.body);
  }
  return Object.assign(new Error(`KSeF API error ${res.status}: ${bodyStr}`), {
    status: res.status,
    body: res.body,
  }) as KsefError;
}
