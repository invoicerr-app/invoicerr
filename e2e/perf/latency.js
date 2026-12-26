// k6: per-route latency of the API on a seeded instance, one request at a time.
//
//   k6 run -e BASE=http://localhost:4000 -e PLAN=plan.json -e CONTEXT=context.json -e OUT=result.json latency.js
//
// One virtual user, one iteration: a warm-up pass over every GET route in the plan (not recorded),
// the recorded passes (fixture.js says how many per route), then SCENARIO_ITERATIONS of the scripted
// mutating scenario and the steps the backend allows once per run. A single request in flight keeps
// the numbers about the route, not contention.
import http from 'k6/http';
import { sleep } from 'k6';
import encoding from 'k6/encoding';
import exec from 'k6/execution';
import { Rate, Trend } from 'k6/metrics';

import {
  GET_PASSES,
  SCENARIO_ITERATIONS,
  SCRIPTED_ACTIONS,
  SLOW_ROUTE_MS,
  SLOW_ROUTE_PASSES,
} from './fixture.js';

const BASE = __ENV.BASE;
const plan = JSON.parse(open(__ENV.PLAN));
const context = JSON.parse(open(__ENV.CONTEXT));

const fixtures = '../cypress/fixtures';
const LOGO = open(`${fixtures}/branding/logo-fixture.png`, 'b');
const ORIGINAL = open(`${fixtures}/import-historical/factur-x-minimum.pdf`, 'b');
const PFX = encoding.b64encode(open(`${fixtures}/signing/e2e-fixture-cert.pfx`, 'b'));
// The throwaway password of the Cypress signing fixture, not a secret.
const PFX_PASSWORD = 'e2e-fake-pfx-password-not-real';

const ACTION_ROUTE = 'POST /api/documents/types/{typeId}/actions/{actionId}';
const keys = [
  ...plan.requests.map((r) => r.route),
  ...plan.scripted.filter((r) => r !== ACTION_ROUTE),
  ...(plan.scripted.includes(ACTION_ROUTE) ? SCRIPTED_ACTIONS.map((a) => `${ACTION_ROUTE} [${a}]`) : []),
];
const durations = {};
const errors = {};
keys.forEach((key, i) => {
  durations[key] = new Trend(`route_${i}`, true);
  errors[key] = new Rate(`route_${i}_errors`);
});

export const options = {
  scenarios: { measure: { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '40m' } },
  summaryTrendStats: ['p(50)', 'p(95)', 'p(99)', 'count'],
};

let clientAddress = '100.66.0.1';
function headers(hasBody) {
  const h = { origin: BASE, cookie: context.cookie, 'x-forwarded-for': clientAddress };
  if (hasBody) h['content-type'] = 'application/json';
  return h;
}

function record(key, res) {
  if (!durations[key]) exec.test.abort(`no metric declared for ${key}`);
  durations[key].add(res.timings.duration);
  errors[key].add(res.status === 0 || res.status >= 400);
  return res;
}

function send(key, method, path, body) {
  const res = http.request(method, BASE + path, body === undefined ? null : JSON.stringify(body), {
    headers: headers(body !== undefined),
    tags: { name: key ?? 'untracked' },
    timeout: '120s',
  });
  return key ? record(key, res) : res;
}

function upload(key, path, name, mime, bytes) {
  const res = http.post(
    BASE + path,
    { file: http.file(bytes, name, mime) },
    {
      headers: { origin: BASE, cookie: context.cookie, 'x-forwarded-for': clientAddress },
      tags: { name: key },
      timeout: '120s',
    },
  );
  return record(key, res);
}

// A body that is not the expected JSON leaves the value undefined: the next step then fails on its
// own and counts as that route's error, instead of ending the whole run.
function json(res, path) {
  if (res.status === 0 || res.status >= 400) return undefined;
  try {
    return path ? res.json(path) : res.json();
  } catch (_) {
    return undefined;
  }
}
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

const passes = {};

function warmUp() {
  for (const r of plan.requests) {
    const res = send(null, 'GET', r.url);
    passes[r.route] = res.timings.duration > SLOW_ROUTE_MS ? SLOW_ROUTE_PASSES : GET_PASSES;
  }
}

function readPass(pass) {
  for (const r of plan.requests) if (pass < passes[r.route]) send(r.route, 'GET', r.url);
}

function lines(n) {
  return Array.from({ length: 5 }, (_, i) => ({
    description: `Line ${i + 1}`,
    quantity: 1 + i,
    unitPrice: 50 + 10 * i,
    vatRate: '19',
    unit: 'hour',
    articleId: context.ids.articles[(n + i) % context.ids.articles.length],
  }));
}

function action(variant, body) {
  const [typeId, actionId] = variant.split(' ');
  return send(`${ACTION_ROUTE} [${variant}]`, 'POST', `/api/documents/types/${typeId}/actions/${actionId}`, body);
}

function waitUntilSent(id) {
  const started = Date.now();
  let status = 'sending';
  while (status === 'sending' && Date.now() - started < 120000) {
    sleep(0.5);
    const res = send(null, 'GET', `/api/documents/${id}?typeId=invoice`);
    if (res.status === 200) status = res.json('status');
  }
}

function documentSteps(n, invoiceId) {
  send('POST /api/documents/types/{typeId}/actions/{actionId}/params/defaults', 'POST',
    '/api/documents/types/invoice/actions/send/params/defaults', { documentId: invoiceId });

  const archiveId = json(send(null, 'GET', `/api/documents/${invoiceId}/archives?typeId=invoice`), '0.id');
  send('POST /api/documents/{id}/archives/{archiveId}/verify', 'POST',
    `/api/documents/${invoiceId}/archives/${archiveId}/verify?typeId=invoice`);

  const scheduleId = json(
    send('POST /api/documents/schedules', 'POST', '/api/documents/schedules', {
      typeId: 'invoice',
      sourceDocumentId: invoiceId,
      actionId: 'duplicate',
      cadence: 'monthly',
      firstOccurrenceAt: `${inDays(60)}T09:00:00.000Z`,
    }),
    'id',
  );
  send('PATCH /api/documents/schedules/{id}', 'PATCH', `/api/documents/schedules/${scheduleId}`, { enabled: false });
  send('DELETE /api/documents/schedules/{id}', 'DELETE', `/api/documents/schedules/${scheduleId}`);

  const displayNumber = json(send(null, 'GET', `/api/documents/${invoiceId}?typeId=invoice`), 'displayNumber');
  const [y, m, d] = today().split('-');
  const statement = send('POST /api/bank-reconciliation/statements', 'POST', '/api/bank-reconciliation/statements', {
    fileName: `statement-${n}.csv`,
    base64: encoding.b64encode(`Date;Amount;Label\n${d}/${m}/${y};10,00;VIR ${displayNumber}\n`),
    currency: 'EUR',
    mapping: {
      dateColumn: 'Date',
      amountColumn: 'Amount',
      labelColumn: 'Label',
      dateFormat: 'DD/MM/YYYY',
      decimalSeparator: ',',
    },
  });
  const statementId = json(statement, 'statement.id');
  const lineId = json(send(null, 'GET', `/api/bank-reconciliation/statements/${statementId}/lines`), 'lines.0.line.id');
  send('POST /api/bank-reconciliation/lines/{id}/reconcile', 'POST', `/api/bank-reconciliation/lines/${lineId}/reconcile`,
    { documentId: invoiceId });

  const paymentId = json(
    action('invoice record-payment', {
      documentId: invoiceId,
      data: {},
      params: { amount: 5, paidAt: today(), method: 'bank_transfer' },
    }),
    'createdPaymentId',
  );
  send('POST /api/payment-ledger/payments/{id}/reverse', 'POST', `/api/payment-ledger/payments/${paymentId}/reverse`,
    { reason: 'Scenario' });
  send('POST /api/payment-ledger/archives', 'POST', `/api/payment-ledger/archives?year=${today().slice(0, 4)}`);
}

function clientSteps(n, clientId) {
  const tokenId = json(
    send('POST /api/clients/{clientId}/portal-access', 'POST', `/api/clients/${clientId}/portal-access`),
    'id',
  );
  send('DELETE /api/clients/{clientId}/portal-access/{tokenId}', 'DELETE',
    `/api/clients/${clientId}/portal-access/${tokenId}`);
  send('POST /api/clients/{clientId}/portal-access', 'POST', `/api/clients/${clientId}/portal-access`);
  send('DELETE /api/clients/{clientId}/portal-access', 'DELETE', `/api/clients/${clientId}/portal-access`);

  send('PATCH /api/payment-methods/{methodId}', 'PATCH', '/api/payment-methods/cash', { enabled: true });
  send('PATCH /api/payment-methods/clients/{clientId}', 'PATCH', `/api/payment-methods/clients/${clientId}`,
    { methodIds: ['cash'] });
  send('PATCH /api/payment-methods/{methodId}', 'PATCH', '/api/payment-methods/cash', { enabled: false });

  const { isActive, ...row } = context.clientTemplate;
  const rows = [{ ...row, rowNumber: 2, name: `Imported ${n}`, contactEmail: `imported-${n}@perf.test` }];
  send('POST /api/clients/import/preview', 'POST', '/api/clients/import/preview', { rows });
  send('POST /api/clients/import', 'POST', '/api/clients/import', { rows });
  const imported = json(send(null, 'GET', `/api/clients?page=1&q=${encodeURIComponent(`Imported ${n}`)}`), 'clients') ?? [];
  for (const c of imported) send(null, 'DELETE', `/api/clients/${c.id}`);
}

function importSteps(n) {
  const name = 'factur-x-minimum.pdf';
  const originalFile = json(
    upload('POST /api/documents/attachments/upload', '/api/documents/attachments/upload', name, 'application/pdf', ORIGINAL),
  );
  send('POST /api/documents/types/{typeId}/import/prefill', 'POST', '/api/documents/types/invoice/import/prefill',
    { originalFile });
  send('POST /api/documents/types/{typeId}/import', 'POST', '/api/documents/types/invoice/import', {
    data: {
      client: context.ids.client,
      issueDate: '2024-03-15',
      dueDate: '2024-04-15',
      currency: 'EUR',
      lines: [{ description: 'Historical consulting', quantity: 3, unit: 'hour', unitPrice: 120, vatRate: '19' }],
    },
    originalNumber: `OLD-${n}`,
    transmissionEvidence: {},
    originalFile,
  });
  const csv = {
    rows: [
      {
        rowNumber: 2,
        originalNumber: `OLD-CSV-${n}`,
        originalFileName: name,
        clientId: context.ids.client,
        issueDate: '2024-01-10',
        dueDate: '2024-02-10',
        currency: 'EUR',
        lineDescription: 'Consulting',
        lineQuantity: '2',
        lineUnit: 'hour',
        lineUnitPrice: '150',
        lineVatRate: '19',
      },
    ],
    files: { [name]: originalFile },
  };
  send('POST /api/documents/types/{typeId}/import/csv/preview', 'POST',
    '/api/documents/types/invoice/import/csv/preview', csv);
  send('POST /api/documents/types/{typeId}/import/csv/confirm', 'POST',
    '/api/documents/types/invoice/import/csv/confirm', csv);
}

function accountSteps(n) {
  const fieldId = json(
    send('POST /api/custom-fields', 'POST', '/api/custom-fields', { target: 'CLIENT', label: `Scenario ${n}`, kind: 'text' }),
    'id',
  );
  send('PATCH /api/custom-fields/{id}', 'PATCH', `/api/custom-fields/${fieldId}`, { label: `Scenario ${n} renamed` });
  send('DELETE /api/custom-fields/{id}', 'DELETE', `/api/custom-fields/${fieldId}`);
  send('POST /api/custom-fields/{id}/restore', 'POST', `/api/custom-fields/${fieldId}/restore`);
  send('DELETE /api/custom-fields/{id}', 'DELETE', `/api/custom-fields/${fieldId}`);

  const invitation = send('POST /api/invitations', 'POST', '/api/invitations', { expiresInDays: 7, role: 'MEMBER' });
  send('POST /api/invitations/validate', 'POST', '/api/invitations/validate', {
    code: json(invitation, 'code'),
    email: `invitee-${n}@perf.test`,
  });
  send('DELETE /api/invitations/{id}', 'DELETE', `/api/invitations/${json(invitation, 'id')}`);

  const companyId = json(
    send('POST /api/companies', 'POST', '/api/companies', { ...context.companyTemplate, name: `Scenario ${n} GmbH` }),
    'id',
  );
  if (companyId) {
    send('POST /api/companies/switch', 'POST', '/api/companies/switch', { companyId });
    send('POST /api/companies/switch', 'POST', '/api/companies/switch', { companyId: context.companyId });
  }

  send('PATCH /api/auth-extended/preferences', 'PATCH', '/api/auth-extended/preferences', { locale: 'en' });
  send('PUT /api/error-tracking/consent', 'PUT', '/api/error-tracking/consent', { granted: false, channel: 'settings' });
  send('POST /api/legal/accept', 'POST', '/api/legal/accept', {});
}

function settingsSteps(n) {
  const { identifiers, ...profile } = context.companyTemplate;
  send('POST /api/company/info', 'POST', '/api/company/info', profile);
  send('POST /api/company/number-formats/infer-pattern', 'POST', '/api/company/number-formats/infer-pattern', {
    typeId: 'invoice',
    lastNumber: 'FA-2026-0142',
    lastIssueDate: today(),
  });

  send('PUT /api/company/email-templates', 'PUT', '/api/company/email-templates', {
    id: 'VERIFICATION_CODE',
    subject: 'Your code',
    body: 'Your code is {{code}}',
  });
  send('PUT /api/documents/types/{typeId}/email-template', 'PUT', '/api/documents/types/quote/email-template', {
    subject: `Quote ${n}`,
    body: 'Please find the quote attached.',
  });
  send('DELETE /api/documents/types/{typeId}/email-template', 'DELETE', '/api/documents/types/quote/email-template');

  send('PUT /api/company/mail-settings', 'PUT', '/api/company/mail-settings', {
    kind: 'resend',
    apiKey: 're_perf',
    fromAddress: 'perf@perf.test',
  });
  send('PUT /api/company/mail-settings/reply-to', 'PUT', '/api/company/mail-settings/reply-to', {
    replyTo: 'billing@perf.test',
  });
  send('DELETE /api/company/mail-settings', 'DELETE', '/api/company/mail-settings');

  send('POST /api/company/currency-rates', 'POST', '/api/company/currency-rates', {
    from: 'USD',
    to: 'EUR',
    rate: 0.8,
    asOf: new Date(Date.UTC(2020, 0, 1 + n)).toISOString(),
  });

  send('PUT /api/company/channels/{providerId}', 'PUT', '/api/company/channels/pdp', {
    environment: 'TEST',
    config: { apiKey: 'perf' },
    isActive: false,
  });
  send('DELETE /api/company/channels/{providerId}', 'DELETE', '/api/company/channels/pdp');

  send('PUT /api/company/branding', 'PUT', '/api/company/branding', { preset: 'modern' });
  send('DELETE /api/company/branding/logo', 'DELETE', '/api/company/branding/logo');
  upload('POST /api/company/branding/logo', '/api/company/branding/logo', 'logo.png', 'image/png', LOGO);

  const certificateId = json(
    send('POST /api/company/signing-certificates', 'POST', '/api/company/signing-certificates', {
      label: `Scenario ${n}`,
      applicability: '*',
      environment: 'TEST',
      pfxBase64: PFX,
      pfxPassword: PFX_PASSWORD,
    }),
    'id',
  );
  send('DELETE /api/company/signing-certificates/{id}', 'DELETE', `/api/company/signing-certificates/${certificateId}`);

  const seriesId = json(
    send('PUT /api/company/atcud-series', 'PUT', '/api/company/atcud-series', {
      typeId: 'quote',
      seriesId: `PERF${n}`,
      validationCode: 'PERFAB12',
    }),
    'id',
  );
  send('DELETE /api/company/atcud-series/{id}', 'DELETE', `/api/company/atcud-series/${seriesId}`);

  send('PUT /api/company/sso', 'PUT', '/api/company/sso', {
    label: 'Perf SSO',
    discoveryUrl: 'https://idp.perf.example/.well-known/openid-configuration',
    clientId: 'perf-client',
    clientSecret: 'perf-client-secret',
    isActive: false,
  });
  const domainId = json(
    send('POST /api/company/sso/domains', 'POST', '/api/company/sso/domains', { domain: `perf-${n}.example` }),
    'id',
  );
  send('DELETE /api/company/sso/domains/{id}', 'DELETE', `/api/company/sso/domains/${domainId}`);
  send('DELETE /api/company/sso', 'DELETE', '/api/company/sso');

  send('PUT /api/documents/received-invoices/reconciliation-settings', 'PUT',
    '/api/documents/received-invoices/reconciliation-settings', { tolerancePercent: 1 });
}

function scenario(n) {
  const clientBody = { ...context.clientTemplate, name: `Scenario ${n}`, contactEmail: `scenario-${n}@perf.test` };
  const clientId = json(send('POST /api/clients', 'POST', '/api/clients', clientBody), 'id');
  send('PATCH /api/clients/{id}', 'PATCH', `/api/clients/${clientId}`, { ...clientBody, id: clientId, name: `Scenario ${n} renamed` });

  const articleId = json(
    send('POST /api/articles', 'POST', '/api/articles', { name: `Scenario ${n}`, type: 'SERVICE', unitPrice: 80, vatRate: 19 }),
    'id',
  );
  send('PATCH /api/articles/{id}', 'PATCH', `/api/articles/${articleId}`, { unitPrice: 85 });
  send('DELETE /api/articles/{id}', 'DELETE', `/api/articles/${articleId}`);

  const data = {
    client: context.ids.clients[n % context.ids.clients.length],
    issueDate: today(),
    currency: 'EUR',
    lines: lines(n),
  };
  const quoteId = json(action('quote save-draft', { data }), 'document.id');
  const converted = action('quote convert-to-invoice', { documentId: quoteId, data });
  const invoiceId = json(converted, 'document.id');
  if (invoiceId) {
    const invoiceData = { ...converted.json('document.data'), dueDate: inDays(30), lines: data.lines };
    const sent = action('invoice send', { documentId: invoiceId, data: invoiceData });
    if (json(sent, 'document.status') === 'sending') waitUntilSent(invoiceId);

    const share = send(
      'POST /api/documents/{id}/share-link',
      'POST',
      `/api/documents/${invoiceId}/share-link?typeId=invoice`,
    );
    send(
      'DELETE /api/documents/{id}/share-link/{tokenId}',
      'DELETE',
      `/api/documents/${invoiceId}/share-link/${json(share, 'id')}?typeId=invoice`,
    );
    documentSteps(n, invoiceId);
  }
  clientSteps(n, clientId);

  const webhookId = json(
    send('POST /api/webhooks', 'POST', '/api/webhooks', { url: 'http://127.0.0.1:9/perf', events: ['COMPANY_CREATED'] }),
    'data.id',
  );
  send('PATCH /api/webhooks/{id}', 'PATCH', `/api/webhooks/${webhookId}`, { url: 'http://127.0.0.1:9/perf-2' });
  send('DELETE /api/webhooks/{id}', 'DELETE', `/api/webhooks/${webhookId}`);

  const projectId = json(
    send('POST /api/projects', 'POST', '/api/projects', { clientId, name: `Scenario ${n}`, hourlyRate: 90 }),
    'id',
  );
  const entry = (description) =>
    json(
      send('POST /api/time-entries', 'POST', '/api/time-entries', {
        projectId,
        date: today(),
        durationMinutes: 45,
        description,
      }),
      'id',
    );
  const entryId = entry('Scenario');
  send('PATCH /api/time-entries/{id}', 'PATCH', `/api/time-entries/${entryId}`, { durationMinutes: 60 });
  send('DELETE /api/time-entries/{id}', 'DELETE', `/api/time-entries/${entryId}`);
  const generated = send('POST /api/time-entries/generate-invoice', 'POST', '/api/time-entries/generate-invoice', {
    clientId,
    entryIds: [entry('Billed')],
  });
  const generatedId = json(generated, 'invoice.id');
  if (generatedId) action('invoice delete', { documentId: generatedId });
  send('PATCH /api/projects/{id}', 'PATCH', `/api/projects/${projectId}`, { isArchived: true });

  const categoryId = json(
    send('POST /api/documents/expense-categories', 'POST', '/api/documents/expense-categories', {
      label: `Scenario ${n}`,
    }),
    'id',
  );
  send('PUT /api/documents/expense-categories/{id}', 'PUT', `/api/documents/expense-categories/${categoryId}`, {
    label: `Scenario ${n} renamed`,
  });
  send('DELETE /api/documents/expense-categories/{id}', 'DELETE', `/api/documents/expense-categories/${categoryId}`);

  const keyId = json(send('POST /api/api-keys', 'POST', '/api/api-keys', { name: `Scenario ${n}` }), 'id');
  send('DELETE /api/api-keys/{id}', 'DELETE', `/api/api-keys/${keyId}`);

  importSteps(n);
  accountSteps(n);
  settingsSteps(n);

  send('DELETE /api/clients/{id}', 'DELETE', `/api/clients/${clientId}`);
}

// The data export answers 429 until its per-company cooldown has passed, so one sample per run.
function oncePerRun() {
  send('POST /api/companies/export', 'POST', '/api/companies/export');
}

export default function measure() {
  const probe = send(null, 'GET', '/api/company/info');
  if (probe.status !== 200) exec.test.abort(`the seeded session does not work: GET /api/company/info answered ${probe.status}`);

  warmUp();
  for (let pass = 0; pass < GET_PASSES; pass++) {
    clientAddress = `100.66.1.${pass + 1}`;
    readPass(pass);
  }
  for (let n = 0; n < SCENARIO_ITERATIONS; n++) {
    clientAddress = `100.66.2.${n + 1}`;
    scenario(n);
  }
  clientAddress = '100.66.3.1';
  oncePerRun();
}

export function handleSummary(data) {
  const routes = {};
  keys.forEach((key, i) => {
    const d = data.metrics[`route_${i}`]?.values;
    const e = data.metrics[`route_${i}_errors`]?.values;
    if (!d) return;
    routes[key] = { p50: d['p(50)'], p95: d['p(95)'], p99: d['p(99)'], count: d.count, errorRate: e ? e.rate : 0 };
  });
  return { [__ENV.OUT]: JSON.stringify({ routes }, null, 2), stdout: `measured ${Object.keys(routes).length} routes\n` };
}

