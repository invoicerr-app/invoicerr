/**
 * The "billit" transport - Billit (`billit.be`), a Belgian Peppol access point that is also
 * registered by the DGFiP as a French "plateforme agreee". Same `DocumentTransport` interface
 * `superpdp-transport.ts` implements, registered the same way (`TransportRegistry.register` - see that
 * file's own header on why nothing here treats a platform specially, and why a company opts in
 * through `Company.invoiceTransportId` alone).
 *
 * ## What it deposits, and why that artifact
 *
 * Billit's `POST /peppol/sendxml` takes a Peppol BIS Billing 3.0 UBL document and puts it on the
 * Peppol network under the sending company's own identity. This transport therefore builds the
 * artifact with `formats/peppol-bis-provider.ts` - the provider that already runs BOTH the base
 * EN 16931 UBL Schematron AND the vendored Peppol BIS delta, both blocking - and deposits exactly
 * those bytes, which are also exactly the bytes it hands back for legal archiving. One artifact,
 * built once, validated once, sent once, archived once.
 *
 * The alternative route (`POST /orders`, Billit's own JSON invoice model, with Billit deriving the
 * UBL and recomputing the totals itself) is deliberately NOT used: it would make the document that
 * leaves the platform a document this codebase never built and can never archive, and it would give
 * the wire format two sources of truth that are free to drift. See `billit/billit-client.ts`'s own
 * header for the endpoint-level side of the same decision.
 *
 * ## Two distinct failure shapes, both loud, neither silent
 *
 * The same split `superpdp-transport.ts`'s own header documents:
 *  - `preflight()` - no Billit channel connected for this company, or a configuration missing any of
 *    the three fields - thrown BEFORE anything is persisted or queued.
 *  - `send()` - connected, but the deposit itself fails (network error, Billit refusing the document
 *    on its own Peppol validation, or Billit answering with no usable InboxItemID) - thrown from
 *    inside `deliver()`, so BullMQ's own retries get a chance to run before `send_failed` is ever
 *    recorded (see `actions/async-send.ts`'s own header).
 * The deposit carries an idempotency key, one per document. A 409 on it is not a success, and a
 * deposit Billit may have received is not retried: both end with an error saying to verify.
 *
 * An accepted deposit with an EMPTY InboxItemID is treated as the SECOND kind of failure, never a
 * success - the hard-success contract (documentation/docs/developer-guide/live-testing.md): a
 * reference nobody can look up is not a reference at all.
 *
 * ## What this transport deliberately does NOT do
 *
 * NO POLLER. A deposit SUCCEEDS the moment Billit accepts the document and hands back an
 * InboxItemID. Billit exposes the delivery outcome afterwards (`GET /orders/{id}`'s own message log,
 * the Peppol IMR/MLR responses, and webhooks), and following that verdict is a `conformity/pollers/`
 * job - separate work, the same named remainder "pdp" and "ksef" already carry, not guessed at here.
 *
 * NO FRENCH "plateforme agreee" FLOW. Billit's PA routing is a different set of endpoints with its
 * own annuaire registration and its own status vocabulary; this transport speaks Peppol only. France
 * already has its own transports ("pdp", "chorus-pro").
 *
 * ## Known limit on the path to production, as of 2026-09-24
 *
 * The API key this transport authenticates with is, in Billit's own words, "only allowed for
 * non-commercial integrations" (https://docs.billit.be/docs/partyid-and-key). A commercial
 * production integration needs OAuth credentials requested from Billit support plus an approval step
 * (https://docs.billit.be/docs/authentication). Nothing in this file assumes otherwise: the
 * credentials are ordinary channel configuration, and swapping the header pair for an OAuth bearer
 * token later is a change confined to `billit/billit-client.ts`.
 */
import { BILLIT_PROVIDER_ID } from '@/modules/documents/transports/provider-ids';

import { logger } from '@/logger/logger.service';
import {
  ChannelCredentialsService,
  ResolvedChannelConfig,
} from '@/modules/company/channels/channels.service';
import { requireChannelCredentials } from './resolve-channel-credentials';
import { buildValidatedArtifact } from './build-validated-artifact';
import { loadSenderAndBuyer } from './load-sender-and-buyer';

import { DocumentFormatProvider } from '../formats/format-provider';
import {
  BillitClient,
  BillitCredentials,
  isBillitKeyConflict,
  mayBillitHaveReceived,
} from './billit/billit-client';
import { billitIdempotencyKey } from './billit/billit-idempotency';
import { failDeposit, failUncertainDeposit } from './submission-failure';
import {
  CredentialFieldDescriptor,
  DocumentTransport,
  DocumentTransportContext,
  DocumentTransportResult,
  formatBuildInputOf,
} from './transport-registry';

/** Issue #526 - exactly the three fields `extractBillitCredentials` below reads, replacing the
 *  frontend's own hard-coded `billit` entry in `PROVIDER_FIELDS` (`channels.settings.tsx`). */
const BILLIT_CREDENTIAL_FIELDS: CredentialFieldDescriptor[] = [
  {
    key: 'baseUrl',
    kind: 'text',
    valueType: 'string',
    required: true,
    placeholder: 'https://api.sandbox.billit.be/v1',
    labelKey: 'settings.channels.fields.baseUrl',
  },
  {
    key: 'apiKey',
    kind: 'secret',
    valueType: 'string',
    required: true,
    labelKey: 'settings.channels.fields.billitApiKey',
  },
  {
    key: 'partyId',
    kind: 'text',
    valueType: 'string',
    required: true,
    placeholder: '1163540',
    labelKey: 'settings.channels.fields.billitPartyId',
  },
];

export interface BillitTransportDeps {
  channelCredentials: ChannelCredentialsService;
  /** The Peppol BIS Billing 3.0 provider (`formats/peppol-bis-provider.ts`) - the ONLY payload this
   *  transport ever deposits, gated by the REAL base EN 16931 UBL Schematron AND the REAL vendored
   *  Peppol delta before this file ever sees the bytes. */
  peppolBisFormatProvider: DocumentFormatProvider;
}

/** Extracts and validates the three fields this transport actually needs out of a resolved config -
 *  shared by `preflight()` and `send()` so neither can drift from what "complete enough to try"
 *  means, the same discipline `extractSuperPdpCredentials` holds. `partyId` is NOT optional and has no
 *  default: Billit's PartyID differs between sandbox and production, and an account covering several
 *  companies has one per company while the key stays the same, so guessing one would silently file
 *  an invoice under the wrong company. */
export function extractBillitCredentials(resolved: ResolvedChannelConfig): BillitCredentials | null {
  const { baseUrl, apiKey, partyId } = resolved.config;
  if (typeof baseUrl !== 'string' || !baseUrl) return null;
  if (typeof apiKey !== 'string' || !apiKey) return null;
  if (typeof partyId !== 'string' || !partyId) return null;
  return { baseUrl, apiKey, partyId };
}

async function requireConnectedBillit(
  channelCredentials: ChannelCredentialsService,
  companyId: string,
): Promise<BillitCredentials> {
  return requireChannelCredentials(
    channelCredentials,
    companyId,
    BILLIT_PROVIDER_ID,
    extractBillitCredentials,
    'Billit',
    'The Billit channel is not connected for this company. Connect it in company settings ' +
      '(Channels → Billit) before sending an invoice through it - there is no default channel.',
  );
}

export function buildBillitTransport(deps: BillitTransportDeps): DocumentTransport {
  return {
    // Runs BEFORE anything is persisted or queued (see this file's own header) - checks ONLY that a
    // usable connection exists; the actual deposit is attempted in `send()` below, at delivery time.
    async preflight(companyId: string): Promise<void> {
      await requireConnectedBillit(deps.channelCredentials, companyId);
    },

    // Issue #499 - see `DocumentTransport.deliversCreditNotes`.
    deliversCreditNotes: true,

    // Issue #526 - see `DocumentTransport.credentialFields`'s own header.
    credentialFields: BILLIT_CREDENTIAL_FIELDS,
    parseCredentials: extractBillitCredentials,

    async send(ctx: DocumentTransportContext): Promise<DocumentTransportResult> {
      // Re-resolved rather than trusting the preflight's own result - the company's configuration
      // could have changed in the (possibly long, retried) time between the two calls, the same
      // reasoning `superpdp-transport.ts` already documents for its own re-resolution.
      const credentials = await requireConnectedBillit(deps.channelCredentials, ctx.companyId);

      // Issue #499: built from `ctx.formatSource` when the caller set one (a credit note, built from the
      // invoice it corrects), from the delivered invoice itself otherwise (`formatBuildInputOf`).
      const buildInput = formatBuildInputOf(ctx);
      const data = (buildInput.document.data ?? {}) as Record<string, unknown>;
      const { company, client } = await loadSenderAndBuyer(ctx, data, 'Cannot deposit to Billit');

      // Same gate `documents.service.ts#downloadDocumentFormat` enforces for a manual download -
      // an invalid EN 16931 / Peppol BIS artifact is never deposited either, just like it is never
      // served. Billit runs its own copy of the Peppol rules and would refuse it anyway; failing
      // here means the seller reads OUR rule citations rather than a foreign platform's.
      const buildResult = await buildValidatedArtifact(
        deps.peppolBisFormatProvider,
        buildInput,
        company,
        client,
        ctx,
        'Cannot deposit to Billit: the generated Peppol BIS document failed validation.',
      );

      const billitClient = new BillitClient(credentials);
      const xml = Buffer.from(buildResult.bytes).toString('utf8');

      let inboxItemId: string;
      try {
        const result = await billitClient.sendPeppolXml(xml, billitIdempotencyKey('peppol', ctx.document.id));
        inboxItemId = result.inboxItemId;
      } catch (error) {
        const failureContext = { companyId: ctx.companyId, documentId: ctx.document.id };
        if (isBillitKeyConflict(error)) {
          failUncertainDeposit(
            'Billit',
            failureContext,
            'Billit already received a deposit of this invoice or is still processing one. Nothing ' +
              'was sent again: check the invoice in Billit.',
          );
        }
        if (mayBillitHaveReceived(error)) {
          const message = error instanceof Error ? error.message : String(error);
          failUncertainDeposit('Billit', failureContext, `Billit may have received the invoice (${message})`);
        }
        failDeposit('Billit', 'Billit', failureContext, error);
      }

      if (!inboxItemId) {
        // THE HARD-SUCCESS CONTRACT (documentation/docs/developer-guide/live-testing.md): an accepted
        // upload with no usable identifier is a FAILURE, never a silent success.
        failUncertainDeposit(
          'Billit',
          { companyId: ctx.companyId, documentId: ctx.document.id },
          'Billit accepted the request but returned no InboxItemID. Check the invoice in Billit.',
        );
      }

      logger.info('Billit deposit accepted', {
        category: 'documents',
        details: { companyId: ctx.companyId, documentId: ctx.document.id, inboxItemId },
      });

      return {
        message:
          `Deposited to Billit for Peppol delivery - InboxItemID ${inboxItemId}. Delivery to the ` +
          'receiver and any invoice response (IMR/MLR) are reported by Billit afterwards; no poller ' +
          'follows them yet (see this transport for that named remainder).',
        reference: inboxItemId,
        providerId: BILLIT_PROVIDER_ID,
        // Legal archiving - the ONLY artifact this transport ever delivers is the Peppol BIS UBL
        // actually deposited (`buildResult.bytes`, already gated valid above): never a second,
        // separately-rendered document nobody actually sent through this transport. The provider's
        // own `id`/`mime` (not a literal) so this can never drift from what `format-registry.ts`
        // itself calls this provider.
        artifacts: [
          {
            role: deps.peppolBisFormatProvider.id,
            mime: deps.peppolBisFormatProvider.mime,
            bytes: buildResult.bytes,
          },
        ],
      };
    },
  };
}
