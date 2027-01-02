/**
 * HTTP client for Billit (`billit.be`) - a Belgian Peppol access point, also registered by the DGFiP
 * as a French "plateforme agreee". Dependency-free (bare `fetch`), the same shape
 * `transports/superpdp/superpdp-client.ts` and `transports/ksef/ksef-client.ts` already hold: one client per
 * platform, parameterized entirely by what the company configured, never by a module-level constant.
 *
 * ## Authentication - two headers, not one
 *
 * Billit does not use OAuth for this integration path. Every call carries BOTH:
 *   - `apikey`   - the account's secret key;
 *   - `partyID`  - which COMPANY of that account the call acts for.
 * Both header names are written exactly like that in Billit's own examples
 * (https://docs.billit.be/docs/partyid-and-key), lower-case `apikey` and a capital `ID` on `partyID`.
 * HTTP header names are case-insensitive on the wire, so the casing here is documentation rather
 * than a functional requirement - it is kept verbatim so a reader comparing this file against their
 * documentation finds the same strings.
 *
 * `partyID` is CONFIGURATION, never a constant, for two independent reasons Billit documents
 * itself: the PartyID of the same company differs between sandbox and production, and an account
 * holding several companies has one PartyID per company while a single API key covers them all. That
 * is why `BillitCredentials` below carries it alongside the key and the base URL, and why
 * `billit-transport.ts` refuses to send when any of the three is missing.
 *
 * ## The one deposit endpoint this client uses
 *
 * `POST {baseUrl}/peppol/sendxml` takes a JSON body `{ "XML": "<the UBL document>" }` and, on
 * HTTP 200, answers with the `InboxItemID` that identifies the submission from then on
 * (https://docs.billit.be/docs/send-ubl-to-peppol-1). Billit runs the Open/Peppol validation rules
 * on the document BEFORE accepting it: a non-compliant document comes back as HTTP 400 with a
 * `Code`/`Description` pair and is never sent (https://docs.billit.be/docs/possible-errors).
 *
 * Deliberately NOT the alternative `POST /v1/orders` route, which takes Billit's own JSON invoice
 * model and lets Billit build the UBL: this codebase already builds a Peppol BIS Billing 3.0
 * document and already gates it through the real EN 16931 + Peppol Schematron rulesets
 * (`formats/peppol-bis-provider.ts`), so handing Billit that exact artifact keeps ONE source of
 * truth for the wire format instead of two that can drift.
 *
 * `getParticipantInformation` is the read-only Peppol directory lookup
 * (https://docs.billit.be/docs/check-via-api) - it is NOT used by `send()`, which would only be
 * slowed down by a second round-trip that Billit itself already performs before accepting a
 * document. It exists because the live spec uses it to prove, in the same run, that the receiver it
 * deposits to is genuinely registered on the Peppol TEST network rather than assumed to be.
 *
 * ## Outbound-URL guard
 *
 * `baseUrl` comes from the company's own channel configuration, so it is checked by
 * `assertPublicOutboundUrl` before every call and the request connects through
 * `pinnedDispatcher(resolved)`, with redirects never followed: the same guard
 * `superpdp/superpdp-client.ts` and `invopop/invopop-client.ts` apply. Without it, whoever can edit
 * the channel could make the backend POST invoice XML to an internal address and read the answer
 * back in the failure message.
 */
import { pinnedDispatcher, type ResolvedOutboundUrl } from '@/utils/outbound-url';

import { resolvePublicProviderBaseUrl } from '../public-provider-base-url';

export interface BillitCredentials {
  /** e.g. `https://api.sandbox.billit.be/v1` - sandbox and production are different hosts. */
  baseUrl: string;
  apiKey: string;
  /** Billit's own PartyID for the company this call acts for - see this file's header. */
  partyId: string;
}

/** What `POST /peppol/sendxml` answers on acceptance. `raw` is kept so a caller can log or quote the
 *  untouched response: Billit's own documentation only promises the `InboxItemID`, and this client
 *  deliberately does not pretend to know the rest of the shape. */
export interface BillitSendResult {
  inboxItemId: string;
  raw: unknown;
}

export interface BillitParticipantInformation {
  registered: boolean;
  identifier: string;
  documentTypes: string[];
  raw: unknown;
}

export class BillitApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Billit's own `Code` when it sent one (e.g. `TheCustomerDoesNotSupportPeppolForType_0`). */
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'BillitApiError';
  }
}

/** A 409 says the key was already used or is being processed, not that the call succeeded. */
export function isBillitKeyConflict(error: unknown): boolean {
  return error instanceof BillitApiError && error.status === 409;
}

/** Connection and TLS failures: the request never left. */
const NEVER_SENT_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** Whether Billit may have received a failed write. False only for a 4xx refusal or a request that
 *  never left (status 0 is this client's own outbound-URL refusal). */
export function mayBillitHaveReceived(error: unknown): boolean {
  if (error instanceof BillitApiError) {
    return error.status !== 0 && !(error.status >= 400 && error.status < 500);
  }
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return !(typeof code === 'string' && NEVER_SENT_CODES.has(code));
}

function idempotencyHeaders(key: string): Record<string, string> {
  return { 'Idempotency-Key': key, 'Idempotency-Version': '2' };
}

/**
 * Billit answers a business refusal with `{"errors":[{"Code":..,"Description":..}]}` - an ARRAY, and
 * genuinely more than one entry at a time (a document breaking the same Peppol rule in two places
 * comes back with one entry per XML location, observed live 2026-09-24). Every entry is kept: the
 * first one alone is often the least useful of them.
 *
 * Not every failure has that shape. A gateway-level one answers with an HTML error page (observed
 * live: an unknown path returns IIS's own 404 page, not JSON), and some endpoints answer a flat
 * `{"Message":..}`. Parsing is therefore best-effort and NEVER throws over the body shape: the
 * status code alone is already enough to fail loudly, and a mangled body must not turn a clean
 * "Billit refused this" into an opaque JSON parse error.
 */
function describeFailure(status: number, body: string): BillitApiError {
  if (status >= 300 && status < 400) {
    // Redirects are never followed (see this file's header); the body of one is not Billit's answer.
    return new BillitApiError(`Billit answered HTTP ${status} (a redirect, never followed).`, status);
  }
  let code: string | undefined;
  let description = body.slice(0, 500);

  const readEntry = (entry: Record<string, unknown>): string | undefined => {
    if (code === undefined && typeof entry.Code === 'string') code = entry.Code;
    if (typeof entry.Description === 'string') return entry.Description;
    if (typeof entry.Message === 'string') return entry.Message;
    return undefined;
  };

  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const entries = Array.isArray(parsed.errors) ? parsed.errors : [parsed];
    const described = entries
      .filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
      .map(readEntry)
      .filter((d): d is string => !!d);
    if (described.length > 0) description = described.join(' | ');
  } catch {
    // Not JSON - `description` keeps the raw (truncated) body, which is more useful than nothing.
  }
  const suffix = code ? ` (${code})` : '';
  return new BillitApiError(`Billit answered HTTP ${status}${suffix}: ${description}`, status, code);
}

/** Billit's own documentation names the field `InboxItemID`. Nothing guarantees the casing of a JSON
 *  key across an API's own versions, and the endpoint may answer with a bare number rather than an
 *  object, so every shape that can honestly be read as "the identifier Billit assigned" is accepted
 *  here - and anything else yields an EMPTY string, which `billit-transport.ts` turns into a
 *  FAILURE, never a silent success (the hard-success contract: a reference nobody can look up is not
 *  a reference at all). */
export function extractInboxItemId(payload: unknown): string {
  if (payload == null) return '';
  if (typeof payload === 'number') return Number.isFinite(payload) ? String(payload) : '';
  if (typeof payload === 'string') return payload.trim();
  if (typeof payload !== 'object') return '';
  const record = payload as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() !== 'inboxitemid') continue;
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string') return value.trim();
  }
  return '';
}

export class BillitClient {
  constructor(private readonly credentials: BillitCredentials) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.credentials.apiKey,
      partyID: this.credentials.partyId,
      Accept: 'application/json',
      ...extra,
    };
  }

  private url(path: string): string {
    return `${this.credentials.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  /** Re-checked before every call, since DNS can change between calls. The message is generic on
   *  purpose: it reaches the user, and naming the reason would make this guard a network-scanning
   *  oracle. */
  private async resolveBaseUrl(): Promise<ResolvedOutboundUrl | null> {
    return resolvePublicProviderBaseUrl(
      this.credentials.baseUrl,
      () => new BillitApiError('Billit baseUrl failed outbound-URL validation.', 0),
    );
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const resolved = await this.resolveBaseUrl();
    return fetch(this.url(path), {
      ...init,
      redirect: 'manual',
      dispatcher: pinnedDispatcher(resolved),
    } as RequestInit);
  }

  /** Deposits ONE Peppol BIS Billing 3.0 UBL document. Resolves only on an accepted deposit; every
   *  other outcome throws `BillitApiError`, which `billit-transport.ts` lets propagate so BullMQ's
   *  own retries run before the send is ever recorded as failed. */
  async sendPeppolXml(xml: string, idempotencyKey: string): Promise<BillitSendResult> {
    const response = await this.request('/peppol/sendxml', {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', ...idempotencyHeaders(idempotencyKey) }),
      body: JSON.stringify({ XML: xml }),
    });
    const body = await response.text();
    if (!response.ok) throw describeFailure(response.status, body);

    let parsed: unknown = body.trim();
    try {
      parsed = JSON.parse(body);
    } catch {
      // A bare, unquoted identifier is still a usable answer - `extractInboxItemId` reads the string.
    }
    return { inboxItemId: extractInboxItemId(parsed), raw: parsed };
  }

  private async json(path: string, init: RequestInit): Promise<unknown> {
    const response = await this.request(path, init);
    const body = await response.text();
    if (!response.ok) throw describeFailure(response.status, body);
    try {
      return JSON.parse(body);
    } catch {
      return body.trim();
    }
  }

  /** Saves one order. Billit answers with the new order id as a bare integer. For a French invoice
   *  stored as an income order, Billit e-reports it by itself (Flow 10). */
  async postOrder(order: Record<string, unknown>, idempotencyKey: string): Promise<unknown> {
    // https://docs.billit.be/reference/order_postorders-1
    return this.json('/orders', {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', ...idempotencyHeaders(idempotencyKey) }),
      body: JSON.stringify(order),
    });
  }

  /** The orders whose number equals `orderNumber`, through Billit's OData `$filter`. */
  async findOrdersByNumber(orderNumber: string): Promise<unknown> {
    // https://docs.billit.be/docs/odata
    const filter = `OrderNumber eq '${orderNumber.replace(/'/g, "''")}'`;
    return this.json(`/orders?$filter=${encodeURIComponent(filter)}`, {
      method: 'GET',
      headers: this.headers(),
    });
  }

  /** Records one payment on an existing order; Billit groups and reports payments itself. */
  async postOrderPayment(
    orderId: string,
    payment: { Amount: number; Date: string; Description?: string },
    idempotencyKey: string,
  ): Promise<unknown> {
    // https://docs.billit.be/docs/how-to-e-report-payments
    return this.json(`/orders/${encodeURIComponent(orderId)}/payments`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', ...idempotencyHeaders(idempotencyKey) }),
      body: JSON.stringify(payment),
    });
  }

  /** Peppol directory lookup for one participant identifier, e.g. `0208:0563846944` or
   *  `9925:BE0437295999`. Read-only; see this file's header for why `send()` does not call it. */
  async getParticipantInformation(identifier: string): Promise<BillitParticipantInformation> {
    const response = await this.request(`/peppol/participantInformation/${encodeURIComponent(identifier)}`, {
      method: 'GET',
      headers: this.headers(),
    });
    const body = await response.text();
    if (!response.ok) throw describeFailure(response.status, body);

    const parsed = JSON.parse(body) as Record<string, unknown>;
    return {
      registered: parsed.Registered === true,
      identifier: typeof parsed.Identifier === 'string' ? parsed.Identifier : identifier,
      documentTypes: Array.isArray(parsed.DocumentTypes)
        ? parsed.DocumentTypes.filter((t): t is string => typeof t === 'string')
        : [],
      raw: parsed,
    };
  }
}
