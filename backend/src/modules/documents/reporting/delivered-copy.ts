import { ReportingObligationCatalogV2 } from './obligation-catalog';
import { ReportingObligation } from './obligation-v2';

export const TRANSPORT_COPY_PROVIDER_ID = 'transport-copy';

/**
 * The document was itself delivered through a transport that carries this copy obligation. Recording it
 * sends nothing, so it needs none of the facts that decide whether a copy may be deposited.
 */
export function isDeliveredCopy(
  obligation: ReportingObligation,
  channelProviderId: string | null | undefined,
): boolean {
  return (
    ReportingObligationCatalogV2.providerChannelId(obligation) === TRANSPORT_COPY_PROVIDER_ID &&
    obligation.channels.some(
      (channel) => channel.dischargedBy === 'transport' && channel.id === channelProviderId,
    )
  );
}
