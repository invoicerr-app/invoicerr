/**
 * HTTP client for the SuperPDP API - supports both:
 *   1. SuperPDP proprietary API (v1.beta) — rich lifecycle statuses (fr:200–fr:213)
 *   2. AFNOR Flow Service (XP Z12-013 standard) — portable across PDPs
 *
 * The client is parameterized by `baseUrl` so the same code works against any PDP that exposes
 * either API shape: the proprietary and AFNOR Flow methods sit side by side below, and each caller
 * picks the methods it needs (no setting switches between the two).
 *
 * Auth: OAuth2 client_credentials (POST /oauth2/token).
 *
 * Source of truth: OpenAPI specs fetched from superpdp.tech/openapi on 2026-06-28.
 *
 * Reprised from git tag `avant-refonte-documents` (`compliance/providers/transmission/pdp/pdp-client.ts`).
 * No longer byte-for-byte: the API-style setting it carried ('superpdp' | 'afnor') was removed, since
 * every caller passed 'superpdp' and nothing ever read it. This client is dependency-free (bare
 * `fetch`/`FormData`/`Blob`), so nothing about the document-engine rebuild required touching it.
 * `superpdp-transport.ts` only calls `authenticate()` + `sendInvoice()` - the AFNOR
 * Flow / directory / lifecycle-push methods below are kept unused rather than trimmed: another
 * transport (KSeF/SdI reuse the same "one client per jurisdiction" shape) or a PDP polling follow-up
 * can reach for them without a second port of this file.
 *
 * `baseUrl` is a company-supplied credential (`PUT /api/company/channels/pdp`), not a fixed constant —
 * this client is deliberately generic over "any PDP that exposes either API shape" (see the AFNOR
 * paragraph above), so it cannot simply hardcode superpdp's own host. Left unvalidated, a tenant could
 * point it at an internal address and have this SHARED backend dial it on their behalf, presenting
 * that tenant's own OAuth credentials to whatever answered — an authenticated SSRF primitive. Every
 * public entry point below (`authenticate`, `request`, `downloadInvoiceFile`) re-validates `baseUrl`
 * through the shared `@/utils/outbound-url.ts` guard before it ever reaches `fetch`: no private/
 * loopback/link-local target, DNS re-resolved on every single call, never trusted once at rest, since
 * a hostname that resolved public when the channel was connected can be repointed internal by the time
 * an invoice is actually sent ("DNS rebinding").
 *
 * Deliberately NOT the same https-only/port-443-only policy `sso.service.ts` applies to a company's
 * OIDC endpoints: this client's own e2e coverage
 * (`74-received-invoice-inbound.cy.ts`) drives the real reception sweep against a genuine local
 * `node:http` server standing in for the sandbox (`cypress.config.ts#startFakeSuperPdpServer`), and
 * `31-national-channels.cy.ts` connects the channel UI against a plain-HTTP closed port — restricting
 * scheme/port here would make both fail on infrastructure this fix has no mandate to rebuild (a real
 * TLS-terminated fake PDP), for a threat (plaintext transport to a LEGITIMATE public PDP) genuinely
 * different from the one this finding is actually about (reaching an INTERNAL host at all), which the
 * private-IP/DNS-rebinding check above already closes regardless of scheme or port. A hard host
 * allowlist (superpdp only) was similarly NOT added: it would contradict this file's own documented
 * "any PDP" design and break a real commercial PDP other than superpdp, which the AFNOR Flow /
 * Directory methods below exist specifically to support.
 *
 * `redirect: 'manual'` on every fetch closes the other half of the same finding — a validated host
 * could still answer with a 30x pointing the SAME request at an internal one, which an auto-followed
 * redirect would silently complete.
 */
import { sleep } from '@/lib/sleep';
import { backoffDelayMs, readResponseBody } from '@/modules/documents/transports/http-retry';
import { pinnedDispatcher, ResolvedOutboundUrl } from '@/utils/outbound-url';

import { resolvePublicProviderBaseUrl } from '../public-provider-base-url';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SuperPdpClientConfig {
  /** API root, e.g. "https://api.superpdp.tech". */
  baseUrl: string;
  /** OAuth2 client credentials. */
  clientId: string;
  clientSecret: string;
}

/**
 * The status codes SuperPDP accepts on `POST /v1.beta/invoice_events`, exactly as its published
 * OpenAPI declares them (`status_code_create`, read 2026-10-31 from
 * `https://api.superpdp.tech/openapi/superpdp.json`). The platform refuses anything outside this
 * enum with a 400, so a code is a compile-time choice here rather than a bare string.
 *
 * The read-side `status_code` schema documents what each one means: `fr:204` acknowledged,
 * `fr:205` accepted, `fr:206` partly accepted, `fr:207` disputed, `fr:208` on hold, `fr:209`
 * completed, `fr:210` refused, `fr:211` payment sent, `fr:212` payment received, `fr:220` (not
 * described in the read-side list). `fr:203` ("made available") is a PLATFORM-emitted status and is
 * deliberately absent from the create enum.
 */
export type SuperPdpStatusCreate =
  'fr:204' | 'fr:205' | 'fr:206' | 'fr:207' | 'fr:208' | 'fr:209' | 'fr:210' | 'fr:211' | 'fr:212' | 'fr:220';

// --- SuperPDP proprietary types ---

/**
 * One `details[].reported_data` entry of `POST /v1.beta/invoice_events` (MDG-43), the field the
 * published OpenAPI keeps current where `amounts` is deprecated. A payment status reports one entry
 * per VAT rate: `type_code` qualifies the amount, `value_percent` carries the rate.
 */
export interface SuperPdpReportedData {
  type_code: string;
  amount: string;
  currency_code: string;
  value_percent: string;
  date: string;
}

/** One lifecycle event as superpdp actually returns it. */
export interface SuperPdpInvoiceEvent {
  id?: number;
  created_at?: string;
  status_code?: string;
  status_text?: string;
  /** Carries `reason` on a rejection — the only place the conformity failure is explained. */
  data?: { reason?: string; [key: string]: unknown };
  details?: { reported_data?: Partial<SuperPdpReportedData>[] }[];
}

export interface SuperPdpInvoice {
  id: number;
  direction: 'in' | 'out';
  external_id?: string;
  /**
   * VERIFIED against the live sandbox on 2026-08-29: `GET /v1.beta/invoices/{id}` returns the
   * lifecycle as `events[]`, NOT as a `status_code` array. The flat field is kept optional for
   * older payloads, but reading it alone is why `poll()` answered "no status codes" — and therefore
   * PENDING — for every deposit, which is how "PDP proven live" stayed green while every document
   * was in fact being rejected.
   */
  status_code?: string[];
  events?: SuperPdpInvoiceEvent[];
  created_at: string;
  updated_at: string;
  en_invoice?: Record<string, unknown>;
  validation_report?: { data: unknown[] };
  [key: string]: unknown;
}

export interface SuperPdpInvoiceList {
  data: SuperPdpInvoice[];
  count: number;
  has_before: boolean;
  has_after: boolean;
}

export interface SuperPdpCompany {
  id: number;
  name: string;
  number: string;
  [key: string]: unknown;
}

/**
 * The VAT facts `PATCH /v1.beta/companies` accepts  -  exactly the two properties of the published
 * OpenAPI's `company_patch` schema (read 2026-11-07). The enum is the platform's own vocabulary for
 * the four French regimes, not a second country table: the mapping from the company profile lives in
 * the SuperPDP e-reporting adapter, never in a country file.
 */
export interface SuperPdpCompanyVatRegime {
  vat_regime: 'monthly' | 'quarterly' | 'simplified' | 'vat_exemption';
  has_vat_on_debits?: boolean;
}

/** AFNOR Z12-012 Annex A transaction categories, as the `b2c_transaction` schema enumerates them. */
export type SuperPdpB2cCategoryCode = 'TLB1' | 'TPS1' | 'TNT1' | 'TMA1';

export interface SuperPdpB2cTransactionSubtotal {
  /** Decimal, as a string, per the platform's own schema (e.g. "20.0"). */
  tax_percent: string;
  taxable_amount: string;
  tax_total: string;
}

export interface SuperPdpB2cTransactionInput {
  date: string;
  currency: string;
  role_code: 'BY' | 'SE';
  category_code: SuperPdpB2cCategoryCode;
  tax_exclusive_amount: string;
  tax_total: string;
  tax_subtotals: SuperPdpB2cTransactionSubtotal[];
  /** UNTDID 2005 / 2475 code, when the platform needs the tax point stated. */
  tax_due_date_type_code?: string;
  /** Idempotency key, 64 characters at most: a known one is neither created again nor returned. */
  external_id?: string;
}

export interface SuperPdpB2cTransaction extends SuperPdpB2cTransactionInput {
  id: number;
  invoice_id?: number;
  ppf_ereporting_id?: number;
}

export interface SuperPdpB2cPaymentSubtotal {
  tax_percent: string;
  amount: string;
  currency_code?: string;
}

export interface SuperPdpB2cPaymentInput {
  date: string;
  subtotals: SuperPdpB2cPaymentSubtotal[];
  external_id?: string;
}

export interface SuperPdpB2cPayment extends SuperPdpB2cPaymentInput {
  id: number;
  invoice_event_id?: number;
  ppf_ereporting_id?: number;
}

/** A party of an international B2B declaration, per the published `b2bint_contact` schema. */
export interface SuperPdpB2bIntContact {
  country: string;
  tax_registration_id?: string;
  company_id?: string;
  company_id_scheme_id?: string;
}

/** One VAT subtotal of an international B2B declaration (`b2bint_tax_subtotal`). */
export interface SuperPdpB2bIntTaxSubtotal {
  taxable_amount: string;
  tax_amount: string;
  tax_category: { code?: string; percent?: string; exemption_reason?: string };
}

/**
 * The writable part of the published `b2bint_invoice` schema (OpenAPI 1.42.0.beta): the data of one
 * invoice issued to, or received from, a business established abroad. `id` and `invoice_id` are
 * read-only and never sent.
 */
export interface SuperPdpB2bIntInvoiceInput {
  direction: 'in' | 'out';
  number: string;
  issue_date: string;
  /** UNTDID 1001 (380 invoice, 381 credit note). */
  type_code: string;
  /** UNTDID 2005 code of the VAT point (3 issue date, 35 delivery, 432 payment). */
  tax_due_date_type_code: string;
  currency_code?: string;
  notes: { subject?: string; content?: string }[];
  /** `id` is the invoicing frame (BT-23), `type_id` the specification identifier. */
  business_process: { id: string; type_id: string };
  seller: SuperPdpB2bIntContact;
  buyer: SuperPdpB2bIntContact;
  total: { currency_code?: string; tax_exclusive_amount?: string; tax_amount: string };
  tax_subtotals: SuperPdpB2bIntTaxSubtotal[];
  references?: { ref_id: string; issue_date?: string }[];
  external_id?: string;
}

export interface SuperPdpB2bIntInvoice extends SuperPdpB2bIntInvoiceInput {
  id: number;
  invoice_id?: number;
  ppf_ereporting_id?: number;
}

/** The published `create_b2bint_payment` schema: one payment of an international B2B invoice. */
export interface SuperPdpB2bIntPaymentInput {
  invoice_number: string;
  issue_date: string;
  payment_date: string;
  role_code: 'BY' | 'SE';
  subtotals: { amount: string; currency_code?: string; tax_percent: string }[];
  external_id?: string;
}

export interface SuperPdpB2bIntPayment extends SuperPdpB2bIntPaymentInput {
  id: number;
  ppf_ereporting_id?: number;
}

/** The four e-reporting collections, each with a create and a list route under `/v1.beta/`. */
export type SuperPdpEReportingCollection =
  'b2c_transactions' | 'b2c_payments' | 'b2bint_invoices' | 'b2bint_payments';

/** What a listed e-reporting record is looked up and judged by. */
export interface SuperPdpEReportingRecord {
  id: number;
  external_id?: string;
  status?: 'pending' | 'to_send' | 'sent' | 'error';
}

const LIST_PAGE_SIZE = 1000;
/** Bounds a search for a key the platform does not hold. */
const LIST_MAX_PAGES = 20;

export interface SuperPdpDirectoryEntry {
  id: number;
  addressing_identifier: string;
  routing_identifier?: string;
  platform_type: 'WK' | 'DFH';
  [key: string]: unknown;
}

// --- AFNOR Flow types ---

export interface AfnorFlowInfo {
  flowId: string;
  submittedAt: string;
  flowSyntax: string;
  flowProfile?: string;
  name: string;
  processingRule?: string;
  trackingId?: string;
  flowDirection: 'In' | 'Out';
  flowType: string;
  acknowledgement?: {
    status: 'Pending' | 'Ok' | 'Error';
    details?: Array<{
      level: 'Error' | 'Warning';
      reasonCode: string;
      reasonMessage: string;
    }>;
  };
  updatedAt: string;
}

export interface AfnorFlowSearchResult {
  results: AfnorFlowInfo[];
  limit: number;
  filters: Record<string, unknown>;
}

// --- Directory types (AFNOR Directory Service) ---

export interface DirectoryLine {
  addressingIdentifier: string;
  siren: string;
  siret?: string;
  routingIdentifier?: string;
  platformType: 'WK' | 'DFH';
  directoryLineStatus: 'Enabled' | 'Disabled' | 'Upcoming';
  [key: string]: unknown;
}

export interface DirectoryLineSearchResult {
  results: DirectoryLine[];
  totalNumberOfResults: number;
}

// --- Error type ---

export class SuperPdpApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown,
    public readonly endpoint: string,
  ) {
    super(`SuperPDP ${endpoint}: ${status} - ${message}`);
    this.name = 'SuperPdpApiError';
  }
}

// --- Token type ---

interface TokenState {
  accessToken: string;
  expiresAt: number; // epoch ms
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_MAX_RETRIES = 3;

export class SuperPdpClient {
  private readonly baseUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  private token: TokenState | null = null;

  constructor(config: SuperPdpClientConfig, opts?: { timeoutMs?: number; maxRetries?: number }) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    this.timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT;
    this.maxRetries = opts?.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  /**
   * Re-checked at the top of every public entry point (`authenticate`, `request`,
   * `downloadInvoiceFile`), not only once when this client is constructed: `baseUrl` came from a
   * tenant's own channel configuration, and DNS is not a fact fixed at connect time — a hostname that
   * resolved to a public IP then can be repointed at an internal one by the time an invoice is
   * actually sent ("DNS rebinding" — see this file's own header). The message thrown here is
   * deliberately generic: `superpdp-transport.ts` folds a caught error's `.message` straight into the
   * `BadRequestException` it returns to the API caller, so leaking WHY (which reason, which address)
   * would turn this guard into a network-scanning oracle for whoever controls the channel config.
   *
   * Returns the `ResolvedOutboundUrl` this check just proved public — every fetch below MUST connect
   * through `pinnedDispatcher(resolved)` rather than letting `fetch` resolve `this.baseUrl`'s hostname
   * a SECOND, independent time: that second resolution is exactly the TOCTOU/DNS-rebinding gap
   * re-validating "immediately before every use" narrows but does not, on its own, close — a
   * short-TTL record can still answer differently the few milliseconds later `fetch` asks again.
   */
  private async resolveBaseUrl(): Promise<ResolvedOutboundUrl | null> {
    return resolvePublicProviderBaseUrl(
      this.baseUrl,
      () => new SuperPdpApiError('PDP baseUrl failed outbound-URL validation.', 0, null, this.baseUrl),
    );
  }

  // -----------------------------------------------------------------------
  // OAuth2
  // -----------------------------------------------------------------------

  async authenticate(): Promise<string> {
    const resolved = await this.resolveBaseUrl();

    if (this.token && Date.now() < this.token.expiresAt - 60_000) {
      return this.token.accessToken;
    }

    const url = `${this.baseUrl}/oauth2/token`;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
      // A validated `baseUrl` could still answer with a 30x pointing this SAME request at an internal
      // address — `fetch`'s own default (`redirect: 'follow'`) would complete that hop with no further
      // check at all. Never followed automatically; a legitimate PDP has no reason to redirect its own
      // OAuth token endpoint.
      redirect: 'manual',
      // Connects to `resolved.address` directly — see `resolveBaseUrl`'s own header on why this, not
      // merely re-validating, is what actually closes the DNS-rebinding window for THIS request.
      dispatcher: pinnedDispatcher(resolved),
    } as RequestInit);

    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new SuperPdpApiError(
        `OAuth token error: ${(json as { error_description?: string }).error_description ?? res.statusText}`,
        res.status,
        json,
        'oauth2/token',
      );
    }

    // A 200 with no (or a blank/non-string) `access_token` is a malformed response, not a rare edge
    // case worth papering over: `json.access_token as string` used to cast it unchecked, so a bad
    // response cached `undefined`/`""` here for up to an hour (`expiresIn`'s own default) — every
    // subsequent call would read that SAME unusable value back out of `this.token` below, never
    // re-authenticate, and fail Bearer auth silently until the cache happened to expire. Refusing
    // loudly HERE, before caching anything, turns that into one immediate, diagnosable failure instead.
    const accessToken = typeof json.access_token === 'string' ? json.access_token : '';
    if (!accessToken) {
      throw new SuperPdpApiError(
        'OAuth token response carried no usable access_token — refusing to cache an unusable token.',
        res.status,
        json,
        'oauth2/token',
      );
    }
    const expiresIn = (json.expires_in as number) ?? 3600;
    this.token = {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
    };
    return accessToken;
  }

  /** Force re-authentication (used by poll() — KSeF lesson: no in-memory cache as source of truth —
   *  and by `request()` below, on a 401, so a token invalidated server-side mid-TTL self-heals on the
   *  VERY NEXT call instead of failing every call until this process happens to restart). */
  clearToken(): void {
    this.token = null;
  }

  // -----------------------------------------------------------------------
  // Generic HTTP
  // -----------------------------------------------------------------------

  async request<T>(
    method: string,
    path: string,
    opts?: {
      body?: unknown;
      contentType?: string;
      formData?: FormData;
      /** `false` makes this call single-attempt: for a POST whose replay must be decided by the
       *  caller (see `createB2cTransactions` and `pushLifecycleStatus`). */
      retry?: boolean;
    },
  ): Promise<T> {
    const maxRetries = opts?.retry === false ? 0 : this.maxRetries;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        await sleep(backoffDelayMs(attempt));
      }

      // Resolved (and pinned) SEPARATELY from whatever `authenticate()` does internally: that call may
      // return a cached token without ever touching the network, and this method's OWN fetch a few
      // lines down needs its own, freshly-checked pin regardless — see `resolveBaseUrl`'s own header.
      const resolved = await this.resolveBaseUrl();
      const token = await this.authenticate();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };

      const fetchOpts: RequestInit = {
        method,
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
        // See `authenticate()`'s own comment on its identical option: never follow a redirect
        // automatically, or a validated `baseUrl` could still bounce this request to an internal one.
        redirect: 'manual',
        dispatcher: pinnedDispatcher(resolved),
      } as RequestInit;

      if (opts?.formData) {
        // FormData: let fetch set Content-Type with boundary
        fetchOpts.body = opts.formData;
      } else if (opts?.body !== undefined && method !== 'GET') {
        headers['Content-Type'] = opts.contentType ?? 'application/json';
        fetchOpts.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
      }

      try {
        const res = await fetch(`${this.baseUrl}${path}`, fetchOpts);
        const respBody = await readResponseBody(res);

        if (res.status >= 500 && attempt < maxRetries) {
          lastError = new SuperPdpApiError(`Server error ${res.status}`, res.status, respBody, path);
          continue;
        }

        if (!res.ok) {
          const msg =
            (respBody as { errorMessage?: string })?.errorMessage ??
            (respBody as { error?: string })?.error ??
            (respBody as { message?: string })?.message ??
            res.statusText;
          // A 401 invalidates whatever this instance has cached — see `clearToken()`'s own header:
          // the token could have been revoked/expired server-side before OUR `expiresAt` margin says
          // it should be, and this instance would otherwise keep handing the exact same bad token to
          // every call until the cache happens to expire on its own. This attempt still fails (401 is
          // in the "never retry" 4xx range just below), but the NEXT call re-authenticates instead of
          // repeating it.
          if (res.status === 401) this.clearToken();
          throw new SuperPdpApiError(msg, res.status, respBody, path);
        }

        return respBody as T;
      } catch (err: unknown) {
        if (err instanceof SuperPdpApiError && err.status >= 400 && err.status < 500) {
          throw err;
        }
        if (attempt < maxRetries) {
          lastError = err;
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  }

  // -----------------------------------------------------------------------
  // SuperPDP proprietary API
  // -----------------------------------------------------------------------

  /**
   * Send an invoice via the SuperPDP proprietary API.
   * Accepts XML (CII/UBL) or PDF (Factur-X) bytes.
   */
  async sendInvoice(
    content: Buffer | Uint8Array,
    opts?: {
      externalId?: string;
      contentType?: string;
      disablePreCheck?: boolean;
    },
  ): Promise<SuperPdpInvoice> {
    const mime = opts?.contentType ?? guessMime(content);
    const buf = toUint8Array(content);

    // Always use multipart form upload (works for both PDF and XML)
    const form = new FormData();
    const ext = mime.includes('pdf') ? 'pdf' : 'xml';
    form.append('file_name', new Blob([buf], { type: mime }), `invoice.${ext}`);

    const params = new URLSearchParams();
    if (opts?.externalId) params.set('external_id', opts.externalId);
    if (opts?.disablePreCheck) params.set('disable_pre_check', 'true');
    const qs = params.toString() ? `?${params}` : '';

    return this.request<SuperPdpInvoice>('POST', `/v1.beta/invoices${qs}`, {
      formData: form,
    });
  }

  async getInvoice(
    id: number,
    format?: 'en16931' | 'original' | 'cii' | 'ubl' | 'factur-x',
  ): Promise<SuperPdpInvoice> {
    const params = format ? `?format=${format}` : '';
    return this.request<SuperPdpInvoice>('GET', `/v1.beta/invoices/${id}${params}`);
  }

  /**
   * Raw file bytes for one deposit — never JSON-parsed, unlike every other method on this class:
   * `request<T>()` only ever branches on `content-type` between `res.json()` and `res.text()` (through
   * `readResponseBody` from `http-retry.ts`), and `res.text()` decodes as UTF-8, which silently corrupts a
   * binary PDF the moment a byte sequence isn't valid UTF-8. Added for RECEPTION (a poller downloading
   * an INBOUND deposit's own original/Factur-X artifact to attach to a `received-invoice` — see
   * `superpdp-reception.ts`): `sendInvoice()`/`getInvoice()` above never needed this because outbound
   * `send()` already holds the bytes it uploaded, in memory, before ever calling superpdp.
   *
   * `format` mirrors `getInvoice`'s own enum (`?format=` query param), same endpoint
   * (`GET /v1.beta/invoices/{id}`), the ONE difference being how the response body is read. LIVE
   * VERIFIED, 2026-09-16 (see `superpdp-reception.live.spec.ts`): there is NO separate `/file`
   * sub-resource — an earlier version of this method guessed one and got a real, live 404 against the
   * sandbox for every deposit tried (fresh and old alike). `GET /v1.beta/invoices/{id}?format=original`
   * is the SAME endpoint `getInvoice()` already calls, except the sandbox answers it with
   * `content-type: application/pdf` (real PDF magic bytes confirmed live) rather than JSON — so
   * `getInvoice()` itself would silently corrupt this exact same response via `request<T>()`'s own
   * `res.text()` fallback (UTF-8-decoding binary bytes) if ever called with `format: 'original'`; this
   * method exists specifically to read the SAME response as `arrayBuffer()` instead. `'original'` (the
   * exact bytes as received, PDF or XML depending on what the sender actually deposited) is the
   * default: the reception poller attaches THAT, never a re-derived EN16931/CII view of it, so the
   * received-invoice record's own downloadable file is byte-identical to what superpdp itself received.
   */
  async downloadInvoiceFile(
    id: number,
    format: 'original' | 'en16931' | 'cii' | 'ubl' | 'factur-x' = 'original',
  ): Promise<{ bytes: Buffer; contentType: string }> {
    const resolved = await this.resolveBaseUrl(); // own, fresh pin — see `request()`'s identical comment
    const token = await this.authenticate();
    const path = `/v1.beta/invoices/${id}?format=${format}`;
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(this.timeoutMs),
      // See `authenticate()`'s own comment on its identical option.
      redirect: 'manual',
      dispatcher: pinnedDispatcher(resolved),
    } as RequestInit);
    const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
    if (!res.ok) {
      // Same error-shaping discipline as `request<T>()` above — a JSON error body is read as JSON,
      // anything else as text, so a failed download surfaces the platform's own explanation rather
      // than a bare status code.
      const isJson = contentType.includes('application/json');
      const body = isJson ? await res.json() : await res.text();
      const msg = isJson
        ? ((body as { errorMessage?: string; error?: string; message?: string }).errorMessage ??
          (body as { error?: string }).error ??
          (body as { message?: string }).message ??
          res.statusText)
        : res.statusText;
      throw new SuperPdpApiError(msg, res.status, body, path);
    }
    const arrayBuffer = await res.arrayBuffer();
    return { bytes: Buffer.from(arrayBuffer), contentType };
  }

  async listInvoices(opts?: {
    direction?: 'in' | 'out';
    date?: string;
    limit?: number;
    startingAfterId?: number;
    /** The platform sorts by id, ascending unless told otherwise. */
    order?: 'asc' | 'desc';
  }): Promise<SuperPdpInvoiceList> {
    const params = new URLSearchParams();
    if (opts?.direction) params.set('direction', opts.direction);
    if (opts?.order) params.set('order', opts.order);
    if (opts?.date) params.set('date', opts.date);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.startingAfterId) params.set('starting_after_id', String(opts.startingAfterId));
    const qs = params.toString() ? `?${params}` : '';
    return this.request<SuperPdpInvoiceList>('GET', `/v1.beta/invoices${qs}`);
  }

  async getCompany(): Promise<SuperPdpCompany> {
    return this.request<SuperPdpCompany>('GET', '/v1.beta/companies/me');
  }

  /**
   * Updates the VAT facts that decide the platform's own e-reporting schedule (`PATCH
   * /v1.beta/companies`, operation `CompanyUpdateVatRegime` in the published OpenAPI, read
   * 2026-11-07). `vat_regime` is required by that schema; `has_vat_on_debits` defaults to false when
   * omitted, so it is always sent explicitly.
   */
  async updateCompanyVatRegime(input: SuperPdpCompanyVatRegime): Promise<SuperPdpCompanyVatRegime> {
    return this.request<SuperPdpCompanyVatRegime>('PATCH', '/v1.beta/companies', { body: input });
  }

  /**
   * Creates B2C transaction declarations (`POST /v1.beta/b2c_transactions`, `CreateTransactions`).
   * The platform stores them immediately and aggregates them to the tax administration on the
   * schedule its own company record declares. Single-attempt (`retry: false`): the report job's own
   * BullMQ retry is the retry. A record whose `external_id` already exists is left out of the
   * response, and is read back with `findByExternalIds`.
   */
  async createB2cTransactions(
    transactions: SuperPdpB2cTransactionInput[],
  ): Promise<SuperPdpB2cTransaction[]> {
    const response = await this.request<{ data?: SuperPdpB2cTransaction[] }>(
      'POST',
      '/v1.beta/b2c_transactions',
      { body: { data: transactions }, retry: false },
    );
    return response?.data ?? [];
  }

  /**
   * Creates B2C payment declarations (`POST /v1.beta/b2c_payments`, `CreatePayment`). Same
   * single-attempt reasoning as `createB2cTransactions` above.
   */
  async createB2cPayments(payments: SuperPdpB2cPaymentInput[]): Promise<SuperPdpB2cPayment[]> {
    const response = await this.request<{ data?: SuperPdpB2cPayment[] }>('POST', '/v1.beta/b2c_payments', {
      body: { data: payments },
      retry: false,
    });
    return response?.data ?? [];
  }

  async createB2bIntInvoices(invoices: SuperPdpB2bIntInvoiceInput[]): Promise<SuperPdpB2bIntInvoice[]> {
    const response = await this.request<{ data?: SuperPdpB2bIntInvoice[] }>(
      'POST',
      '/v1.beta/b2bint_invoices',
      {
        body: { data: invoices },
        retry: false,
      },
    );
    return response?.data ?? [];
  }

  async createB2bIntPayments(payments: SuperPdpB2bIntPaymentInput[]): Promise<SuperPdpB2bIntPayment[]> {
    const response = await this.request<{ data?: SuperPdpB2bIntPayment[] }>(
      'POST',
      '/v1.beta/b2bint_payments',
      {
        body: { data: payments },
        retry: false,
      },
    );
    return response?.data ?? [];
  }

  /**
   * Reads back the records holding `externalIds`. The list routes have no filter on that key, so the
   * collection is walked newest first until every key is found. A key absent from the result was not
   * found.
   */
  async findByExternalIds<T extends SuperPdpEReportingRecord>(
    collection: SuperPdpEReportingCollection,
    externalIds: string[],
  ): Promise<Map<string, T>> {
    const wanted = new Set(externalIds);
    const found = new Map<string, T>();
    let before: number | undefined;
    for (let page = 0; page < LIST_MAX_PAGES && found.size < wanted.size; page++) {
      const params = new URLSearchParams({ order: 'desc', limit: String(LIST_PAGE_SIZE) });
      if (before !== undefined) params.set('ending_before_id', String(before));
      const response = await this.request<{ data?: T[]; has_more?: boolean }>(
        'GET',
        `/v1.beta/${collection}?${params}`,
      );
      const records = response?.data ?? [];
      for (const record of records) {
        if (record.external_id && wanted.has(record.external_id)) found.set(record.external_id, record);
      }
      const oldest = Math.min(...records.map((record) => record.id));
      if (!response?.has_more || records.length === 0 || (before !== undefined && oldest >= before)) break;
      before = oldest;
    }
    return found;
  }

  // -----------------------------------------------------------------------
  // SuperPDP French Directory (annuaire routing)
  // -----------------------------------------------------------------------

  async lookupDirectoryEntries(siren: string): Promise<SuperPdpDirectoryEntry[]> {
    const res = await this.request<{ data: SuperPdpDirectoryEntry[] }>(
      'GET',
      `/v1.beta/french_directory/entries?number=${encodeURIComponent(siren)}`,
    );
    return res.data ?? [];
  }

  // -----------------------------------------------------------------------
  // AFNOR Flow Service (XP Z12-013 standard)
  // -----------------------------------------------------------------------

  /**
   * Submit a flow via the AFNOR Flow API (POST /v1/flows).
   * `file` is the raw invoice bytes (PDF or XML).
   * `flowInfo` qualifies the flow (syntax, profile, processing rule, tracking id).
   */
  async submitFlow(
    file: Buffer | Uint8Array,
    flowInfo: {
      flowSyntax: 'CII' | 'UBL' | 'Factur-X' | 'CDAR' | 'FRR';
      flowProfile?: 'Basic' | 'CIUS' | 'Extended-CTC-FR';
      name: string;
      processingRule?: string;
      trackingId?: string;
    },
  ): Promise<AfnorFlowInfo> {
    const buf = toUint8Array(file);
    const form = new FormData();
    const ext = flowInfo.flowSyntax === 'Factur-X' ? 'pdf' : 'xml';
    const mime = ext === 'pdf' ? 'application/pdf' : 'application/xml';
    form.append('file', new Blob([buf], { type: mime }), `${flowInfo.name}.${ext}`);
    // Only emit optional args when explicitly set: superpdp's AFNOR Flux sandbox returns
    // `501 — processingRule are not yet supported as argument` if processingRule is present.
    const flowInfoPayload: Record<string, unknown> = {
      flowSyntax: flowInfo.flowSyntax,
      flowProfile: flowInfo.flowProfile ?? 'Extended-CTC-FR',
      name: flowInfo.name,
    };
    if (flowInfo.processingRule !== undefined) flowInfoPayload.processingRule = flowInfo.processingRule;
    if (flowInfo.trackingId !== undefined) flowInfoPayload.trackingId = flowInfo.trackingId;
    form.append('flowInfo', new Blob([JSON.stringify(flowInfoPayload)], { type: 'application/json' }));

    return this.request<AfnorFlowInfo>('POST', '/afnor-flow/v1/flows', {
      formData: form,
    });
  }

  async searchFlows(
    filters: {
      flowType?: string;
      flowDirection?: 'In' | 'Out';
      trackingId?: string;
      ackStatus?: 'Pending' | 'Ok' | 'Error';
      updatedAfter?: string;
    },
    limit = 10,
  ): Promise<AfnorFlowSearchResult> {
    return this.request<AfnorFlowSearchResult>('POST', '/afnor-flow/v1/flows/search', {
      body: { where: filters, limit },
    });
  }

  async getFlow(flowId: string): Promise<AfnorFlowInfo> {
    return this.request<AfnorFlowInfo>('GET', `/afnor-flow/v1/flows/${encodeURIComponent(flowId)}`);
  }

  // -----------------------------------------------------------------------
  // Lifecycle status push (a party notifying the PDP of a status change: outbound seller codes like
  // fr:211/fr:212, or BUYER-side codes like fr:204/fr:205 pushed from the RECEPTION side; see
  // `superpdp-reception.ts`'s own header for the received-invoice "approve"/"reject"/"paid" actions)
  // -----------------------------------------------------------------------

  /**
   * Push a lifecycle status event to the PDP for a deposited invoice.
   *
   * SuperPDP's own endpoint, per its published OpenAPI (read 2026-10-31):
   * `POST /v1.beta/invoice_events` with `{ invoice_id, status_code, details? }`. The path this
   * method used to call, `POST /v1.beta/invoices/{id}/lifecycle_events`, does not exist on the API
   * at all: every live attempt answered a generic `404 {"http_status_code":404}` (see
   * `documentation/docs/developer-guide/live-testing.md`), which is exactly what an unregistered
   * route returns. The status was therefore never delivered.
   *
   * `details[].reason` is NOT a free-text motivation: the OpenAPI types it as a ReasonCode
   * (MDT-113, the list in AFNOR XP Z12-012), so a sentence sent there is a validation error at
   * best. The free text belongs in `details[].notes[].contents[].content` (MDG-39), the field
   * SuperPDP added in 1.28.0 exactly for the motivation of an `fr:210` event. `refusal` therefore
   * carries both halves, and only a code is ever put in `reason`.
   *
   * No retry, deliberately: the OpenAPI exposes no idempotency key for this POST, so a timeout
   * after the platform created the event would create a second one on the next `request()` retry.
   * A caller that does retry reads `listInvoiceEvents` first. The OpenAPI also states that a `fr:212` event
   * without details reports the invoice's total as the paid amount.
   */
  async pushLifecycleStatus(
    invoiceId: number,
    code: SuperPdpStatusCreate,
    refusal?: { reasonCode: string; motivation?: string },
    reportedData?: SuperPdpReportedData[],
  ): Promise<SuperPdpInvoiceEvent> {
    const motivation = refusal?.motivation?.trim();
    const detail = {
      ...(refusal ? { reason: refusal.reasonCode } : {}),
      ...(motivation ? { notes: [{ contents: [{ content: motivation }] }] } : {}),
      ...(reportedData && reportedData.length > 0 ? { reported_data: reportedData } : {}),
    };
    const details = Object.keys(detail).length > 0 ? [detail] : undefined;
    return this.request<SuperPdpInvoiceEvent>('POST', '/v1.beta/invoice_events', {
      body: {
        invoice_id: invoiceId,
        status_code: code,
        ...(details ? { details } : {}),
      },
      retry: false,
    });
  }

  /** Every event of one deposited invoice (`GET /v1.beta/invoice_events`, sorted by ascending id). */
  async listInvoiceEvents(invoiceId: number): Promise<SuperPdpInvoiceEvent[]> {
    const events: SuperPdpInvoiceEvent[] = [];
    let after: number | undefined;
    for (;;) {
      const params = new URLSearchParams({ invoice_id: String(invoiceId), limit: String(LIST_PAGE_SIZE) });
      if (after !== undefined) params.set('starting_after_id', String(after));
      const response = await this.request<{ data?: SuperPdpInvoiceEvent[]; has_after?: boolean }>(
        'GET',
        `/v1.beta/invoice_events?${params}`,
      );
      // An unreadable answer must never pass for "no event yet": the caller would send again.
      if (!Array.isArray(response?.data)) {
        throw new SuperPdpApiError('Unreadable invoice event list.', 200, response, 'invoice_events');
      }
      events.push(...response.data);
      if (!response.has_after) return events;
      const last = response.data.at(-1)?.id;
      if (last === undefined || (after !== undefined && last <= after)) {
        throw new SuperPdpApiError('Incomplete invoice event list.', 200, response, 'invoice_events');
      }
      after = last;
    }
  }

  // -----------------------------------------------------------------------
  // AFNOR Directory Service (XP Z12-013 standard)
  // -----------------------------------------------------------------------

  async searchDirectoryLines(
    filters: {
      siret?: string;
      siren?: string;
      addressingIdentifier?: string;
    },
    limit = 10,
  ): Promise<DirectoryLineSearchResult> {
    return this.request<DirectoryLineSearchResult>('POST', '/afnor-directory/v1/directory-line/search', {
      body: {
        filters: Object.fromEntries(
          Object.entries(filters)
            .filter(([, v]) => v !== undefined)
            .map(([k, v]) => [k, { op: 'strict', value: v }]),
        ),
        limit,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function guessMime(content: Buffer | Uint8Array): string {
  const bytes = content instanceof Uint8Array ? content : new Uint8Array(content);
  // PDF magic: %PDF
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return 'application/pdf';
  }
  // XML: starts with < (possibly with BOM or whitespace)
  if (bytes[0] === 0x3c || bytes[0] === 0xef /* UTF-8 BOM */ || bytes[0] === 0xff /* UTF-16 BE BOM */) {
    return 'application/xml';
  }
  return 'application/xml';
}

function toUint8Array(data: Buffer | Uint8Array): Uint8Array<ArrayBuffer> {
  // Copy into a fresh ArrayBuffer to guarantee ArrayBuffer (not SharedArrayBuffer)
  const src = Buffer.isBuffer(data)
    ? data
    : Buffer.from(data.buffer, srcByteOffset(data), srcByteLength(data));
  const ab = new ArrayBuffer(src.byteLength);
  new Uint8Array(ab).set(src);
  return new Uint8Array(ab);
}

function srcByteOffset(d: Uint8Array): number {
  return d.byteOffset;
}

function srcByteLength(d: Uint8Array): number {
  return d.byteLength;
}
