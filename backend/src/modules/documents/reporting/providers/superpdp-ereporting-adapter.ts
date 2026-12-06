/**
 * SuperPDP's implementation of the French accredited-platform (PA) e-reporting API.
 *
 * Four published routes, read from `https://api.superpdp.tech/openapi/superpdp.json` on 2026-11-07
 * (the fourth on 2026-12-06, version 1.42.0.beta):
 * - `POST /v1.beta/b2c_transactions` (`CreateTransactions`), the B2C invoice-data declaration;
 * - `POST /v1.beta/b2c_payments` (`CreatePayment`), the payment-data declaration;
 * - `PATCH /v1.beta/companies` (`CompanyUpdateVatRegime`), the VAT regime the platform's own
 *   declaration schedule depends on;
 * - `POST /v1.beta/invoice_events`, a lifecycle status of an invoice deposited on the platform, which
 *   carries the payment of a domestic B2B invoice when the obligation names one;
 * - `POST /v1.beta/b2bint_invoices` and `POST /v1.beta/b2bint_payments`, the invoice and payment data of
 *   an operation with a business established abroad (flows 10.1 and 10.2 of the external specifications).
 *
 * No live round-trip was run from this environment: no SuperPDP sandbox credential is available here.
 * The live spec (`fr-pa-declaration-provider.live.spec.ts`) is gated by `liveDescribe`, so CI never
 * pretends this integration was exercised. Everything below is the published schema, not a guess at
 * a private API.
 */
import { PDP_PROVIDER_ID } from '@/modules/documents/transports/provider-ids';
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';
import { resolveChannelCredentials } from '../../transports/resolve-channel-credentials';

import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { DeclaredInvoice, DeclaredPayment, DeclarationResult } from '../declaration-provider';
import { EReportingAdapter } from '../ereporting-adapter';
import {
  SuperPdpClient,
  SuperPdpB2bIntInvoiceInput,
  SuperPdpB2bIntPaymentInput,
  SuperPdpB2bIntTaxSubtotal,
  SuperPdpB2cTransactionInput,
  SuperPdpStatusCreate,
} from '../../transports/superpdp/superpdp-client';
import { extractSuperPdpCredentials } from '../../transports/superpdp-transport';

/** The four values the platform's `company_patch.vat_regime` enum accepts, keyed by the company
 *  profile's own French regime. A value outside this table is refused: the platform would reject it
 *  anyway, and a default would silently declare under the wrong schedule. */
const VAT_REGIME_BY_PROFILE: Record<string, 'monthly' | 'quarterly' | 'simplified' | 'vat_exemption'> = {
  FRANCHISE: 'vat_exemption',
  REAL_MONTHLY: 'monthly',
  REAL_QUARTERLY: 'quarterly',
  SIMPLIFIED: 'simplified',
};

function money(value: number): string {
  return value.toFixed(2);
}

function percent(value: number): string {
  return value.toFixed(2);
}

async function requireCredentials(
  channelCredentials: ChannelCredentialsService,
  companyId: string,
): Promise<{ baseUrl: string; clientId: string; clientSecret: string }> {
  const credentials = await resolveChannelCredentials(
    channelCredentials,
    companyId,
    PDP_PROVIDER_ID,
    extractSuperPdpCredentials,
  );
  if (!credentials) {
    // Let the runner classify this as `report:blocked`, never as a declaration.
    throw new ChannelNotConnectedError(
      PDP_PROVIDER_ID,
      'The French accredited platform is not connected for this company. Connect it in company ' +
        'settings (Channels) before its e-reporting obligation can be declared.',
    );
  }
  return credentials;
}

function categoryCodeOf(invoice: DeclaredInvoice): 'TLB1' | 'TPS1' | 'TMA1' {
  const natures = invoice.lineNatures;
  if (!natures || natures.length === 0) {
    throw new Error(
      'Cannot declare this invoice to the accredited platform: at least one line has no article, ' +
        'so it cannot be classified as goods (TLB1) or services (TPS1).',
    );
  }
  const services = natures.filter((nature) => nature === 'service').length;
  if (services === natures.length) return 'TPS1';
  if (services === 0) return 'TLB1';
  // A mixed invoice keeps both categories in one declaration: the AFNOR Z12-012 transaction category
  // for a mixed operation is TMA1. Amounts stay grouped by VAT rate, exactly as the platform expects.
  return 'TMA1';
}

function transactionPayload(invoice: DeclaredInvoice): SuperPdpB2cTransactionInput {
  const groups = new Map<number, { taxable: number; tax: number }>();
  for (const line of invoice.lines) {
    if (line.vatRatePercent === null) {
      throw new Error(
        `Cannot declare invoice ${invoice.number}: a line has no resolvable VAT rate, and the ` +
          'accredited platform requires one per VAT subtotal.',
      );
    }
    const group = groups.get(line.vatRatePercent) ?? { taxable: 0, tax: 0 };
    group.taxable += line.netAmount;
    group.tax += line.vatAmount;
    groups.set(line.vatRatePercent, group);
  }

  return {
    date: invoice.issueDate,
    currency: invoice.currency,
    role_code: 'SE',
    category_code: categoryCodeOf(invoice),
    tax_exclusive_amount: money(invoice.netTotal),
    tax_total: money(invoice.vatTotal),
    tax_subtotals: [...groups.entries()]
      .sort(([left], [right]) => left - right)
      .map(([rate, group]) => ({
        tax_percent: percent(rate),
        taxable_amount: money(group.taxable),
        tax_total: money(group.tax),
      })),
  };
}

function paymentPayload(payment: DeclaredPayment): {
  date: string;
  subtotals: {
    category_code: 'TLB1' | 'TPS1' | 'TMA1';
    tax_percent: string;
    amount: string;
    currency_code: string;
  }[];
} {
  const category = categoryCodeOf(payment.invoice);
  return {
    date: payment.paidAt,
    subtotals: payment.subtotals.map((subtotal) => ({
      category_code: category,
      tax_percent: percent(subtotal.vatRatePercent),
      // The platform's subtotal amount is the gross amount received at that rate.
      amount: money(subtotal.taxableAmount + subtotal.vatAmount),
      currency_code: payment.currency,
    })),
  };
}

/** The lifecycle codes this adapter may send as a payment status: the platform's own create enum
 *  limited to the payment ones. Anything else in country data is refused before any call. */
const PAYMENT_STATUS_CODES: readonly SuperPdpStatusCreate[] = ['fr:212'];

/** `MEN`, the received-amount type code of a payment status (BR-FR-CDV-CL-11). */
const RECEIVED_AMOUNT_TYPE_CODE = 'MEN';

function paymentStatusCode(code: string): SuperPdpStatusCreate {
  const known = PAYMENT_STATUS_CODES.find((candidate) => candidate === code);
  if (!known) {
    throw new Error(
      `The payment status "${code}" is not a payment status this platform accepts  -  nothing was sent.`,
    );
  }
  return known;
}

/** The deposited invoice's platform id, or a named refusal when the invoice never reached the
 *  platform: a status needs an invoice the platform already holds. */
function depositedInvoiceId(payment: DeclaredPayment): number {
  const deposit = payment.deposit;
  if (!deposit?.reference || deposit.transportId !== PDP_PROVIDER_ID) {
    throw new ChannelNotConnectedError(
      PDP_PROVIDER_ID,
      'This invoice was not delivered through the accredited platform, so the platform holds no ' +
        'invoice to attach its payment status to. Nothing was declared.',
    );
  }
  const trimmed = deposit.reference.trim();
  const invoiceId = trimmed === '' ? Number.NaN : Number(trimmed);
  if (!Number.isInteger(invoiceId) || invoiceId < 0) {
    throw new Error(
      `The platform reference "${deposit.reference}" of this invoice is not a platform invoice id  -  ` +
        'refusing to attach a payment status to an invoice that could only be missing.',
    );
  }
  return invoiceId;
}

function paymentStatusData(payment: DeclaredPayment) {
  return payment.subtotals.map((subtotal) => ({
    type_code: RECEIVED_AMOUNT_TYPE_CODE,
    // The amount received at that rate, VAT included, as for the B2C payment route.
    amount: money(subtotal.taxableAmount + subtotal.vatAmount),
    currency_code: payment.currency,
    value_percent: percent(subtotal.vatRatePercent),
    date: payment.paidAt,
  }));
}

/** The flows this adapter routes to the international B2B routes, by the obligation's own flow. */
const INTERNATIONAL_INVOICE_FLOW = '10.1';
const INTERNATIONAL_PAYMENT_FLOW = '10.2';

/** UNTDID 1001 type codes the international invoice route accepts, by document type. */
const TYPE_CODE_BY_DOCUMENT_TYPE: Record<string, string> = { invoice: '380', 'credit-note': '381' };

/** The specification identifier of an e-reporting record (BT-24 of the external specifications). */
const EREPORTING_SPECIFICATION_ID = 'urn.cpro.gouv.fr:1p0:ereporting';

/** UNTDID 2005: VAT due at the issue date, or on payment. */
const TAX_POINT_ISSUE_DATE = '3';
const TAX_POINT_PAYMENT = '432';

function refuseUnknownFlow(flow: string): never {
  throw new Error(`The e-reporting flow "${flow}" is not implemented by this adapter: nothing sent.`);
}

function businessProcessOf(invoice: DeclaredInvoice): string {
  const category = categoryCodeOf(invoice);
  if (category === 'TPS1') return 'S1';
  if (category === 'TLB1') return 'B1';
  return 'M1';
}

/** A 0% line carries no category of its own: only the tax engine's resolved one (intra-EU supply,
 *  export, reverse charge, out of scope) says which it is, so a 0% line without one is refused. */
function taxSubtotalsOf(invoice: DeclaredInvoice): SuperPdpB2bIntTaxSubtotal[] {
  const groups = new Map<string, SuperPdpB2bIntTaxSubtotal & { taxable: number; tax: number }>();
  for (const line of invoice.lines) {
    if (line.vatRatePercent === null) {
      throw new Error(
        `Cannot declare invoice ${invoice.number}: a line has no resolvable VAT rate, and the ` +
          'accredited platform requires one per VAT subtotal.',
      );
    }
    const code = line.vatCategory ?? (line.vatRatePercent > 0 ? 'S' : undefined);
    if (!code) {
      throw new Error(
        `Cannot declare invoice ${invoice.number}: a line at 0% VAT carries no resolved VAT category, so ` +
          'it cannot be told apart between an intra-EU supply, an export and an out-of-scope operation.',
      );
    }
    const key = `${code}|${line.vatRatePercent}|${line.exemptionReason ?? ''}`;
    const group = groups.get(key) ?? {
      taxable_amount: '',
      tax_amount: '',
      tax_category: {
        code,
        percent: percent(line.vatRatePercent),
        ...(line.exemptionReason ? { exemption_reason: line.exemptionReason } : {}),
      },
      taxable: 0,
      tax: 0,
    };
    group.taxable += line.netAmount;
    group.tax += line.vatAmount;
    groups.set(key, group);
  }
  return [...groups.values()].map(({ taxable, tax, tax_category }) => ({
    taxable_amount: money(taxable),
    tax_amount: money(tax),
    tax_category,
  }));
}

function internationalInvoicePayload(invoice: DeclaredInvoice): SuperPdpB2bIntInvoiceInput {
  const typeCode = TYPE_CODE_BY_DOCUMENT_TYPE[invoice.typeId];
  if (!typeCode) {
    throw new Error(`The document type "${invoice.typeId}" has no invoice type code on this route.`);
  }
  const buyerCountry = invoice.buyer.countryCode;
  const sellerCountry = invoice.seller.countryCode;
  if (!buyerCountry || !sellerCountry) {
    throw new Error(
      `Cannot declare invoice ${invoice.number}: the international B2B route requires the country of ` +
        'both parties, and one could not be resolved.',
    );
  }
  const servicesOnCollection = categoryCodeOf(invoice) === 'TPS1' && invoice.vatOnCollection === true;
  return {
    direction: 'out',
    number: invoice.number,
    issue_date: invoice.issueDate,
    type_code: typeCode,
    tax_due_date_type_code: servicesOnCollection ? TAX_POINT_PAYMENT : TAX_POINT_ISSUE_DATE,
    currency_code: invoice.currency,
    notes: [],
    business_process: { id: businessProcessOf(invoice), type_id: EREPORTING_SPECIFICATION_ID },
    seller: {
      country: sellerCountry,
      ...(invoice.seller.vatNumber ? { tax_registration_id: invoice.seller.vatNumber } : {}),
    },
    buyer: {
      country: buyerCountry,
      ...(invoice.buyer.vatNumber ? { tax_registration_id: invoice.buyer.vatNumber } : {}),
    },
    total: {
      currency_code: invoice.currency,
      tax_exclusive_amount: money(invoice.netTotal),
      tax_amount: money(invoice.vatTotal),
    },
    tax_subtotals: taxSubtotalsOf(invoice),
    ...(invoice.correctedInvoice
      ? {
          references: [
            { ref_id: invoice.correctedInvoice.number, issue_date: invoice.correctedInvoice.issueDate },
          ],
        }
      : {}),
  };
}

function internationalPaymentPayload(payment: DeclaredPayment): SuperPdpB2bIntPaymentInput {
  return {
    invoice_number: payment.invoice.number,
    issue_date: payment.invoice.issueDate,
    payment_date: payment.paidAt,
    role_code: 'SE',
    subtotals: payment.subtotals.map((subtotal) => ({
      // The amount received at that rate, VAT included, as for the B2C payment route.
      amount: money(subtotal.taxableAmount + subtotal.vatAmount),
      currency_code: payment.currency,
      tax_percent: percent(subtotal.vatRatePercent),
    })),
  };
}

/**
 * The platform's own id is journaled as the declaration's `authorityId` because the mechanism needs
 * ONE non-empty reference, but it is NOT a tax-administration reference: the platform aggregates and
 * transmits later. `statusText` says so in words a user reads on the Declarations screen.
 */
function submitted(
  reference: string,
  rawPayload: unknown,
  label: 'transaction' | 'payment' | 'payment status' | 'international invoice' | 'international payment',
): DeclarationResult {
  return {
    statusCode: 'SUBMITTED',
    statusText:
      `Recorded by the accredited platform as ${label} ${reference}. This is the platform's own ` +
      'record, not a tax administration reference: transmission happens on the platform side.',
    authorityId: reference,
    referenceKind: 'platform',
    observedAt: new Date(),
    rawPayload,
  };
}

export interface SuperPdpEReportingAdapterDeps {
  channelCredentials: ChannelCredentialsService;
  /** Injectable for the unit specs; production builds the real client from the connected config. */
  buildClient?: (credentials: { baseUrl: string; clientId: string; clientSecret: string }) => SuperPdpClient;
}

export function buildSuperPdpEReportingAdapter(deps: SuperPdpEReportingAdapterDeps): EReportingAdapter {
  const build =
    deps.buildClient ??
    ((credentials) =>
      new SuperPdpClient({
        baseUrl: credentials.baseUrl,
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
      }));

  async function clientFor(companyId: string): Promise<SuperPdpClient> {
    return build(await requireCredentials(deps.channelCredentials, companyId));
  }

  return {
    transportId: PDP_PROVIDER_ID,

    async declareTransaction(companyId, invoice) {
      if (invoice.flow) {
        if (invoice.flow !== INTERNATIONAL_INVOICE_FLOW) refuseUnknownFlow(invoice.flow);
        const payload = internationalInvoicePayload(invoice);
        const client = await clientFor(companyId);
        const record = (await client.createB2bIntInvoices([payload]))[0];
        if (!record || typeof record.id !== 'number') {
          throw new Error(
            'The accredited platform accepted the international B2B invoice without returning a record ' +
              'id  -  refusing to journal a reference nobody can look up.',
          );
        }
        return submitted(String(record.id), record, 'international invoice');
      }
      const client = await clientFor(companyId);
      const created = await client.createB2cTransactions([transactionPayload(invoice)]);
      const record = created[0];
      if (!record || typeof record.id !== 'number') {
        throw new Error(
          'The accredited platform accepted the B2C declaration without returning a record id  -  ' +
            'refusing to journal a reference nobody can look up.',
        );
      }
      return submitted(String(record.id), record, 'transaction');
    },

    async declarePayment(companyId, payment) {
      const flow = payment.invoice.flow;
      if (flow) {
        if (flow !== INTERNATIONAL_PAYMENT_FLOW) refuseUnknownFlow(flow);
        const payload = internationalPaymentPayload(payment);
        const client = await clientFor(companyId);
        const record = (await client.createB2bIntPayments([payload]))[0];
        if (!record || typeof record.id !== 'number') {
          throw new Error(
            'The accredited platform accepted the international B2B payment without returning a record ' +
              'id  -  refusing to journal a reference nobody can look up.',
          );
        }
        return submitted(String(record.id), record, 'international payment');
      }
      if (payment.lifecycleStatus) {
        const code = paymentStatusCode(payment.lifecycleStatus);
        const invoiceId = depositedInvoiceId(payment);
        const client = await clientFor(companyId);
        const reportedData = paymentStatusData(payment);
        const event = await client.pushLifecycleStatus(invoiceId, code, undefined, reportedData);
        if (!event || typeof event.id !== 'number') {
          throw new Error(
            'The accredited platform accepted the payment status without returning an event id  -  ' +
              'refusing to journal a reference nobody can look up.',
          );
        }
        return submitted(String(event.id), event, 'payment status');
      }
      const client = await clientFor(companyId);
      const created = await client.createB2cPayments([paymentPayload(payment)]);
      const record = created[0];
      if (!record || typeof record.id !== 'number') {
        throw new Error(
          'The accredited platform accepted the B2C payment without returning a record id  -  ' +
            'refusing to journal a reference nobody can look up.',
        );
      }
      return submitted(String(record.id), record, 'payment');
    },

    async syncCompanyProfile(companyId, profile) {
      const vatRegime = VAT_REGIME_BY_PROFILE[profile.vatRegime];
      if (!vatRegime) {
        throw new Error(
          `The company's VAT regime "${profile.vatRegime}" has no published SuperPDP equivalent  -  ` +
            'refusing to leave the platform on a different declaration schedule than the law sets.',
        );
      }
      const client = await clientFor(companyId);
      await client.updateCompanyVatRegime({
        vat_regime: vatRegime,
        has_vat_on_debits: profile.vatOnDebits,
      });
    },
  };
}

/** Kept exported for the provider spec's fixture: a party is never declared by this adapter, but the
 *  type documents what `DeclaredInvoice` carries. */
