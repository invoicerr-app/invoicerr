/**
 * Billit's implementation of the French accredited-platform (PA) e-reporting channel.
 *
 * Billit has no dedicated e-reporting route: it e-reports what is stored in it. Three documented calls:
 * - `POST /v1/orders` with an income invoice whose customer is a private person (not VAT liable)
 *   is reported as a B2C transaction (Flow 10.3), https://docs.billit.be/docs/e-report-income-invoicesb2c-pa;
 * - `GET /v1/orders?$filter=OrderNumber eq '...'` resolves the order a payment belongs to,
 *   https://docs.billit.be/docs/odata;
 * - `POST /v1/orders/{orderID}/payments` records the payment, which Billit reports as Flow 10.4,
 *   https://docs.billit.be/docs/how-to-e-report-payments.
 *
 * The reporting cycle (VAT regime) is set in the Billit interface and the documentation lists no
 * route for it, so this adapter has no `syncCompanyProfile`. A credit note is refused: no documented
 * order shape carries one for e-reporting. No live round-trip was run: the gated live spec is the
 * only place one may be claimed.
 */
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { resolveChannelCredentials } from '../../transports/resolve-channel-credentials';
import { BILLIT_PROVIDER_ID } from '../../transports/provider-ids';
import { BillitClient, BillitCredentials } from '../../transports/billit/billit-client';
import { extractBillitCredentials } from '../../transports/billit-transport';
import { DeclaredInvoice, DeclaredPayment, DeclarationResult } from '../declaration-provider';
import { EReportingAdapter } from '../ereporting-adapter';
import { FRENCH_PA_PROVIDER_ID } from './fr-pa-declaration-provider';

async function requireCredentials(
  channelCredentials: ChannelCredentialsService,
  companyId: string,
): Promise<BillitCredentials> {
  const credentials = await resolveChannelCredentials(
    channelCredentials,
    companyId,
    BILLIT_PROVIDER_ID,
    extractBillitCredentials,
  );
  if (!credentials) {
    throw new ChannelNotConnectedError(
      FRENCH_PA_PROVIDER_ID,
      'Billit is not connected for this company (or its credentials are incomplete). Connect it in ' +
        'company settings (Channels) before its e-reporting obligation can be declared.',
    );
  }
  return credentials;
}

function orderPayload(invoice: DeclaredInvoice): Record<string, unknown> {
  if (invoice.correctedInvoice) {
    throw new ChannelNotConnectedError(
      FRENCH_PA_PROVIDER_ID,
      'Billit publishes no order shape for e-reporting a credit note, so this correction was not ' +
        'declared. Declare it on the platform side.',
    );
  }
  const countryCode = invoice.buyer.countryCode ?? invoice.seller.countryCode;
  if (!countryCode) {
    throw new Error(`Cannot declare invoice ${invoice.number}: neither party carries a country code.`);
  }
  const address: Record<string, string> = {
    AddressType: 'InvoiceAddress',
    Name: invoice.buyer.name,
    CountryCode: countryCode,
  };
  if (invoice.buyer.address) address.Street = invoice.buyer.address;
  if (invoice.buyer.postalCode) address.Zipcode = invoice.buyer.postalCode;
  if (invoice.buyer.city) address.City = invoice.buyer.city;

  return {
    OrderType: 'Invoice',
    OrderDirection: 'Income',
    OrderNumber: invoice.number,
    OrderDate: invoice.issueDate,
    Currency: invoice.currency,
    Customer: {
      PartyType: 'Customer',
      Name: invoice.buyer.name,
      VATLiable: false,
      Addresses: [address],
    },
    OrderLines: invoice.lines.map((line) => {
      if (line.vatRatePercent === null) {
        throw new Error(
          `Cannot declare invoice ${invoice.number}: a line has no resolvable VAT rate, and the ` +
            'accredited platform requires one per line.',
        );
      }
      // The net amount is what was declared; a unit price times quantity would drift on a discount.
      const quantity = line.quantity > 0 ? line.quantity : 1;
      return {
        Quantity: quantity,
        UnitPriceExcl: Number((line.netAmount / quantity).toFixed(6)),
        Description: line.description,
        VATPercentage: line.vatRatePercent,
      };
    }),
  };
}

function readId(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object') {
    const id = (value as Record<string, unknown>).OrderID;
    if (typeof id === 'number' || typeof id === 'string') return readId(id);
  }
  return '';
}

function ordersOf(body: unknown): { OrderID?: unknown; OrderNumber?: unknown }[] {
  if (Array.isArray(body)) return body;
  const items = (body as { Items?: unknown } | null)?.Items;
  return Array.isArray(items) ? items : [];
}

/** The platform's own record id is journaled as `authorityId`: it is not a tax administration
 *  reference, Billit aggregates and transmits on its schedule. */
function submitted(
  reference: string,
  rawPayload: unknown,
  label: 'transaction' | 'payment',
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

export interface BillitEReportingAdapterDeps {
  channelCredentials: ChannelCredentialsService;
  /** Injectable for the unit specs; production builds the real client from the connected config. */
  buildClient?: (credentials: BillitCredentials) => BillitClient;
}

export function buildBillitEReportingAdapter(deps: BillitEReportingAdapterDeps): EReportingAdapter {
  const build = deps.buildClient ?? ((credentials) => new BillitClient(credentials));

  async function clientFor(companyId: string): Promise<BillitClient> {
    return build(await requireCredentials(deps.channelCredentials, companyId));
  }

  return {
    transportId: BILLIT_PROVIDER_ID,

    async declareTransaction(companyId, invoice) {
      const payload = orderPayload(invoice);
      const client = await clientFor(companyId);
      const answer = await client.postOrder(payload);
      const orderId = readId(answer);
      if (!orderId) {
        throw new Error(
          'The accredited platform accepted the B2C declaration without returning an order id  -  ' +
            'refusing to journal a reference nobody can look up.',
        );
      }
      return submitted(orderId, { orderId, answer }, 'transaction');
    },

    async declarePayment(companyId, payment: DeclaredPayment) {
      const client = await clientFor(companyId);
      const found = ordersOf(await client.findOrdersByNumber(payment.invoice.number)).find(
        (order) => order.OrderNumber === payment.invoice.number,
      );
      const orderId = readId(found?.OrderID);
      if (!orderId) {
        throw new Error(
          `The accredited platform holds no order numbered ${payment.invoice.number}: declare the ` +
            'invoice before its payment.',
        );
      }
      const answer = await client.postOrderPayment(orderId, {
        Amount: payment.amount,
        Date: payment.paidAt,
      });
      return submitted(`${orderId}/${payment.paymentId}`, { orderId, answer }, 'payment');
    },
  };
}
