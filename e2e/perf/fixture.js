// Everything the measurement holds fixed so that two runs are comparable: the seed's size, how many
// samples each route gets, and how a route's parameters are filled. Read by node (seed, plan) and by
// k6 (latency.js), so it stays plain data with no runtime import.

export const SEED = {
  clients: 25,
  articles: 15,
  quotes: 120,
  draftInvoices: 200,
  sentInvoices: 25,
};

// One warm-up pass, unrecorded, then this many recorded passes over every GET route. A route whose
// warm-up request took longer than SLOW_ROUTE_MS gets SLOW_ROUTE_PASSES instead, so one slow export
// does not decide the length of the whole run.
export const GET_PASSES = 60;
export const SLOW_ROUTE_MS = 1000;
export const SLOW_ROUTE_PASSES = 10;
export const SCENARIO_ITERATIONS = 20;

const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getUTCFullYear()}-01-01`;

// `<previous segment>/{param}` first, then `{param}` alone.
export const PATH_PARAMS = {
  'articles/{id}': (c) => c.ids.article,
  'clients/{id}': (c) => c.ids.client,
  'clients/{clientId}': (c) => c.ids.client,
  'projects/{id}': (c) => c.ids.project,
  'webhooks/{id}': (c) => c.ids.webhook,
  'documents/{id}': (c) => c.ids.sentInvoice,
  'payments/{documentId}': (c) => c.ids.sentInvoice,
  'documents/{token}': (c) => c.ids.shareToken,
  'types/{typeId}': () => 'invoice',
  'actions/{actionId}': () => 'send',
  'formats/{syntax}': () => 'cii',
  'references/{entity}': () => 'client',
  '{entity}/{refId}': (c) => c.ids.client,
  'country-readiness/{countryCode}': (c) => c.countryCode,
  'capabilities/{countryCode}': (c) => c.countryCode,
};

export const QUERY_VALUES = {
  typeId: () => 'invoice',
  page: () => '1',
  pageSize: () => '25',
  q: () => 'Client',
  query: () => 'Client',
  email: (c) => c.email,
  countryCode: (c) => c.countryCode,
  partyType: () => 'COMPANY',
  from: yearStart,
  to: today,
  target: () => 'DOCUMENT',
};

// Optional query parameters sent anyway, because the app always sends them.
export const OPTIONAL_QUERY = ['typeId', 'page', 'pageSize'];

export const EXCLUDED = {
  'GET /api/documents/events': 'server-sent event stream, never completes',
  'GET /api/address-autocomplete/search': 'calls an external geocoder',
  'GET /api/company-lookup': 'calls an external company registry',
  'GET /api/sirene/siret/{siret}': 'calls an external company registry',
  'GET /api/sso/lookup': 'resolves DNS for the e-mail domain',
  'GET /api/documents/types/{typeId}/fields/{fieldKey}/rows': 'the seeded invoice type has no row-selection field',
  'GET /api/documents/attachments/{fileRef}': 'needs an uploaded attachment',
  'GET /api/documents/received-invoices/upload/{fileRef}/ocr': 'needs an OCR upload, no OCR service on the runner',
  'GET /api/documents/received-invoices/{id}/file': 'needs a received invoice, no OCR service on the runner',
  'GET /api/documents/received-invoices/{id}/reconciliation': 'needs a received invoice, no OCR service on the runner',
  'GET /api/public/signatures/{token}': 'needs a pending e-signature request',
  'GET /api/public/signatures/{token}/document': 'needs a pending e-signature request',
  'GET /api/portal/me': 'needs a client-portal session',
  'GET /api/portal/statement': 'needs a client-portal session',
  'GET /api/portal/quotes': 'needs a client-portal session',
  'GET /api/portal/documents/{typeId}/{id}/pdf': 'needs a client-portal session',
  'GET /api/logs': 'instance administrator log stream',
  'GET /api/instance/danger/preflight': 'needs an instance operator account',
  'GET /api/documents/{id}/original': 'needs a document imported from another tool',
  'POST /api/danger/otp': 'destroys the seeded company',
  'POST /api/danger/reset/company-data': 'destroys the seeded company',
  'POST /api/danger/delete-company': 'destroys the seeded company',
  'POST /api/instance/danger/otp': 'destroys the instance',
  'POST /api/instance/danger/reset': 'destroys the instance',
  'DELETE /api/companies/leave': 'destroys the seeded company',
  'POST /api/companies/transfer': 'gives the seeded company away',
  'POST /api/auth-extended/set-password': "changes the session user's credentials",
  'POST /api/mcp': 'JSON-RPC endpoint, one route for every tool',
  'POST /api/company/mail-settings/test': 'sends a test e-mail through a company SMTP server',
  'POST /api/documents/received-invoices/upload': 'runs OCR, no OCR service on the runner',
  'POST /api/public/signatures/{token}/otp': 'needs a pending e-signature request',
  'POST /api/public/signatures/{token}/sign': 'needs a pending e-signature request',
  'POST /api/portal/quotes/{id}/request-signature': 'needs a client-portal session',
  'POST /api/portal/quotes/{id}/refuse': 'needs a client-portal session',
  'POST /api/portal/documents/invoice/{id}/checkout-session': 'needs a client-portal session and a payment provider',
  'PATCH /api/companies/members/{userId}': 'needs a second member in the seeded company',
  'DELETE /api/companies/members/{userId}': 'needs a second member in the seeded company',
  'DELETE /api/companies/transfer/{id}': 'needs a pending ownership transfer to a second member',
  'POST /api/account/transfers/{id}/accept': 'needs an ownership transfer offered by another user',
  'PUT /api/company/number-format': 'retired route, always answers 405',
  'POST /api/company/number-formats/declare-last-number': 'refused once numbering has started, and the seed issues invoices',
  'POST /api/company/sso/domains/{id}/verify': 'resolves a DNS TXT record',
  'POST /api/documents/received-invoices/{id}/accept-variance': 'needs a received invoice, no OCR service on the runner',
};

// Mutating routes `latency.js` drives on every scenario iteration, then the ones it drives once per
// run because the backend refuses to repeat them.
export const SCRIPTED = [
  'POST /api/clients',
  'PATCH /api/clients/{id}',
  'POST /api/articles',
  'PATCH /api/articles/{id}',
  'DELETE /api/articles/{id}',
  'POST /api/documents/types/{typeId}/actions/{actionId}',
  'POST /api/documents/{id}/share-link',
  'DELETE /api/documents/{id}/share-link/{tokenId}',
  'POST /api/documents/{id}/archives/{archiveId}/verify',
  'POST /api/documents/types/{typeId}/actions/{actionId}/params/defaults',
  'POST /api/documents/schedules',
  'PATCH /api/documents/schedules/{id}',
  'DELETE /api/documents/schedules/{id}',
  'POST /api/bank-reconciliation/statements',
  'POST /api/bank-reconciliation/lines/{id}/reconcile',
  'POST /api/payment-ledger/payments/{id}/reverse',
  'POST /api/payment-ledger/archives',
  'POST /api/clients/{clientId}/portal-access',
  'DELETE /api/clients/{clientId}/portal-access/{tokenId}',
  'DELETE /api/clients/{clientId}/portal-access',
  'PATCH /api/payment-methods/{methodId}',
  'PATCH /api/payment-methods/clients/{clientId}',
  'POST /api/webhooks',
  'PATCH /api/webhooks/{id}',
  'DELETE /api/webhooks/{id}',
  'POST /api/projects',
  'POST /api/time-entries',
  'PATCH /api/time-entries/{id}',
  'DELETE /api/time-entries/{id}',
  'POST /api/time-entries/generate-invoice',
  'PATCH /api/projects/{id}',
  'POST /api/documents/expense-categories',
  'PUT /api/documents/expense-categories/{id}',
  'DELETE /api/documents/expense-categories/{id}',
  'POST /api/api-keys',
  'DELETE /api/api-keys/{id}',
  'POST /api/clients/import/preview',
  'POST /api/clients/import',
  'POST /api/documents/attachments/upload',
  'POST /api/documents/types/{typeId}/import/prefill',
  'POST /api/documents/types/{typeId}/import',
  'POST /api/documents/types/{typeId}/import/csv/preview',
  'POST /api/documents/types/{typeId}/import/csv/confirm',
  'POST /api/custom-fields',
  'PATCH /api/custom-fields/{id}',
  'DELETE /api/custom-fields/{id}',
  'POST /api/custom-fields/{id}/restore',
  'POST /api/invitations',
  'POST /api/invitations/validate',
  'DELETE /api/invitations/{id}',
  'POST /api/companies',
  'POST /api/companies/switch',
  'POST /api/company/info',
  'POST /api/company/number-formats/infer-pattern',
  'PUT /api/company/email-templates',
  'PUT /api/documents/types/{typeId}/email-template',
  'DELETE /api/documents/types/{typeId}/email-template',
  'PUT /api/company/mail-settings',
  'PUT /api/company/mail-settings/reply-to',
  'DELETE /api/company/mail-settings',
  'POST /api/company/currency-rates',
  'PUT /api/company/channels/{providerId}',
  'DELETE /api/company/channels/{providerId}',
  'PUT /api/company/branding',
  'DELETE /api/company/branding/logo',
  'POST /api/company/branding/logo',
  'POST /api/company/signing-certificates',
  'DELETE /api/company/signing-certificates/{id}',
  'PUT /api/company/atcud-series',
  'DELETE /api/company/atcud-series/{id}',
  'PUT /api/company/sso',
  'POST /api/company/sso/domains',
  'DELETE /api/company/sso/domains/{id}',
  'DELETE /api/company/sso',
  'PUT /api/documents/received-invoices/reconciliation-settings',
  'PATCH /api/auth-extended/preferences',
  'PUT /api/error-tracking/consent',
  'POST /api/legal/accept',
  'DELETE /api/clients/{id}',
  'POST /api/companies/export',
];

// The document actions the scenario runs through the one generic action route, each measured apart.
export const SCRIPTED_ACTIONS = [
  'quote save-draft',
  'quote convert-to-invoice',
  'invoice send',
  'invoice record-payment',
  'invoice delete',
];
