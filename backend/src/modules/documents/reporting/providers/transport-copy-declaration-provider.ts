/**
 * A declaration discharged by depositing a copy of the invoice through a delivery transport the
 * company already connected, for an operation that transport does not carry to the buyer: the buyer
 * still receives the invoice by its own channel, and the authority receives the same document through
 * the transport. Which transports may carry the copy is data: the `transport` channels listed next to
 * this provider on the company country's obligation.
 *
 * A document already delivered through one of those transports is discharged by that delivery, so
 * nothing is deposited twice.
 */
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { resolveCompanyCountryCode } from '../../country-policy/country-policy';
import { findOwnedDocument } from '../../persistence';
import type { TransportRegistry } from '../../transports/transport-registry';
import { DeclarationProvider, DeclarationResult, DeclaredInvoice } from '../declaration-provider';
import { defaultReportingObligationCatalogV2, ReportingObligationCatalogV2 } from '../obligation-catalog';

export const TRANSPORT_COPY_PROVIDER_ID = 'transport-copy';

/** Journaled when the copy was handed to the transport; the authority's own receipts follow it. */
export const TRANSPORT_COPY_DEPOSITED = 'copy:deposited';
/** Journaled when the document itself was delivered through a copy transport. */
export const TRANSPORT_COPY_DELIVERED = 'copy:delivered';

export interface TransportCopyDeclarationProviderDeps {
  channelCredentials: ChannelCredentialsService;
  transports?: TransportRegistry;
  catalog?: ReportingObligationCatalogV2;
  loadDocument?: typeof findOwnedDocument;
}

export function buildTransportCopyDeclarationProvider(
  deps: TransportCopyDeclarationProviderDeps,
): DeclarationProvider {
  const catalog = deps.catalog ?? defaultReportingObligationCatalogV2;
  const loadDocument = deps.loadDocument ?? findOwnedDocument;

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
      if (!invoice.buyer.vatNumber?.trim()) {
        throw new ChannelNotConnectedError(
          TRANSPORT_COPY_PROVIDER_ID,
          `The client has no VAT number, which the copy sent through "${transportId}" must carry to ` +
            'identify a foreign buyer. Add it to the client, then retry the declaration.',
        );
      }

      const result = await deps.transports.resolve(transportId).send({
        companyId,
        document,
        label: invoice.typeId,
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
