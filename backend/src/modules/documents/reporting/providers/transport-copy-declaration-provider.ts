/**
 * A declaration discharged by depositing a copy of the invoice through a delivery transport the
 * company already connected, for an operation that transport does not carry to the buyer: the buyer
 * still receives the invoice by its own channel, and the authority receives the same document through
 * the transport. Which transports may carry the copy is data: the `transport` channels listed next to
 * this provider on the company country's obligation.
 *
 * A document already delivered through one of those transports is discharged by that delivery, so
 * nothing is deposited twice.
 *
 * A credit note owns no client and no amounts: its copy is built from the invoice it corrects, through
 * the same source its own delivery uses, so the authority receives the TD04 the buyer would have.
 */
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { resolveCompanyCountryCode } from '../../country-policy/country-policy';
import { buildCreditNoteDescriptor } from '../../descriptors/credit-note.descriptor';
import { resolveCreditNoteDeliverySource } from '../../formats/credit-note-source';
import { findOwnedDocument } from '../../persistence';
import type { TransportRegistry } from '../../transports/transport-registry';
import { DeclarationProvider, DeclarationResult, DeclaredInvoice } from '../declaration-provider';
import { TRANSPORT_COPY_PROVIDER_ID } from '../delivered-copy';
import { defaultReportingObligationCatalogV2, ReportingObligationCatalogV2 } from '../obligation-catalog';

export { TRANSPORT_COPY_PROVIDER_ID };

/** Journaled when the copy was handed to the transport; the authority's own receipts follow it. */
export const TRANSPORT_COPY_DEPOSITED = 'copy:deposited';
/** Journaled when the document itself was delivered through a copy transport. */
export const TRANSPORT_COPY_DELIVERED = 'copy:delivered';

export interface TransportCopyDeclarationProviderDeps {
  channelCredentials: ChannelCredentialsService;
  transports?: TransportRegistry;
  catalog?: ReportingObligationCatalogV2;
  loadDocument?: typeof findOwnedDocument;
  resolveCreditNoteSource?: typeof resolveCreditNoteDeliverySource;
}

const CREDIT_NOTE_TYPE_ID = 'credit-note';

export function buildTransportCopyDeclarationProvider(
  deps: TransportCopyDeclarationProviderDeps,
): DeclarationProvider {
  const catalog = deps.catalog ?? defaultReportingObligationCatalogV2;
  const loadDocument = deps.loadDocument ?? findOwnedDocument;
  const resolveCreditNoteSource = deps.resolveCreditNoteSource ?? resolveCreditNoteDeliverySource;

  function copyTransportIds(countryCode: string | undefined, typeId: string): string[] {
    const ids = catalog
      .obligationsFor(countryCode)
      .filter(
        (obligation) =>
          (obligation.scope.documentTypes as string[]).includes(typeId) &&
          obligation.channels.some(
            (channel) => channel.dischargedBy === 'provider' && channel.id === TRANSPORT_COPY_PROVIDER_ID,
          ),
      )
      .flatMap((obligation) => obligation.channels)
      .filter((channel) => channel.dischargedBy === 'transport')
      .map((channel) => channel.id);
    return [...new Set(ids)];
  }

  return {
    providerId: TRANSPORT_COPY_PROVIDER_ID,

    async declare(companyId: string, invoice: DeclaredInvoice): Promise<DeclarationResult> {
      const countryCode = await resolveCompanyCountryCode(companyId);
      const transportIds = copyTransportIds(countryCode, invoice.typeId);
      const document = await loadDocument(companyId, invoice.typeId, invoice.documentId);

      if (document.channelProviderId && transportIds.includes(document.channelProviderId)) {
        const reference = document.transportRef?.trim();
        return {
          statusCode: TRANSPORT_COPY_DELIVERED,
          statusText: `Delivered through "${document.channelProviderId}": the delivery is the declaration.`,
          authorityId: reference || `${document.channelProviderId}:${invoice.documentId}`,
          referenceKind: reference ? 'platform' : 'synthesized',
          observedAt: new Date(),
          rawPayload: { transportId: document.channelProviderId, transportRef: reference ?? null },
        };
      }

      const channels = await deps.channelCredentials.listCompanyChannels(companyId);
      const transportId = transportIds.find((id) =>
        channels.some((channel) => channel.isActive && channel.providerId === id),
      );
      if (!transportId || !deps.transports?.has(transportId)) {
        throw new ChannelNotConnectedError(
          TRANSPORT_COPY_PROVIDER_ID,
          `No connected channel can carry the copy of this ${invoice.typeId} to the tax authority. ` +
            `Connect one of: ${transportIds.join(', ') || '(none listed)'} in company settings (Channels).`,
        );
      }
      if (!invoice.buyer.vatNumber?.trim() && !invoice.buyer.legalId?.trim()) {
        throw new ChannelNotConnectedError(
          TRANSPORT_COPY_PROVIDER_ID,
          `The client has neither a VAT number nor a tax identifier, one of which the copy sent through ` +
            `"${transportId}" must carry to identify a foreign buyer. Add it to the client, then retry ` +
            'the declaration.',
        );
      }

      const transport = deps.transports.resolve(transportId);
      const isCreditNote = invoice.typeId === CREDIT_NOTE_TYPE_ID;
      if (isCreditNote && !transport.deliversCreditNotes) {
        throw new ChannelNotConnectedError(
          TRANSPORT_COPY_PROVIDER_ID,
          `"${transportId}" cannot carry a credit note, so the copy of this credit note cannot reach ` +
            'the tax authority through it.',
        );
      }
      // Resolved before the send: a refusal here (no number on the corrected invoice, no corrected
      // line left) leaves nothing deposited, so a retry is safe.
      const formatSource = isCreditNote
        ? await resolveCreditNoteSource(companyId, document, buildCreditNoteDescriptor())
        : undefined;

      const result = await transport.send({
        companyId,
        document,
        label: invoice.typeId,
        ...(formatSource ? { formatSource } : {}),
      });
      // Never throw past this point: a retried job would deposit the copy a second time.
      const reference = result.reference?.trim() || null;
      return {
        statusCode: TRANSPORT_COPY_DEPOSITED,
        statusText: result.message,
        authorityId: reference ?? `${transportId}:${invoice.documentId}`,
        referenceKind: 'synthesized',
        observedAt: new Date(),
        rawPayload: { transportId, transportRef: reference, message: result.message },
      };
    },
  };
}
