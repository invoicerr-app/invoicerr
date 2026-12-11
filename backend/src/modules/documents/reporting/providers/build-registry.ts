/**
 * Builds the registry every declarative-reporting consumer resolves a provider from. Lives outside
 * `documents-core.module.ts` so a company settings write can reach the same wiring without importing
 * the module graph (`reporting/profile-sync.ts`).
 */
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { DeclarationProviderRegistry } from '../declaration-provider';
import { EReportingAdapterRegistry } from '../ereporting-adapter';
import { BILLIT_PROVIDER_ID, INVOPOP_PROVIDER_ID, IOPOLE_PROVIDER_ID } from '../../transports/provider-ids';
import { buildBillitEReportingAdapter } from './billit-ereporting-adapter';
import { buildFrenchPaDeclarationProvider } from './fr-pa-declaration-provider';
import { buildPtAtDeclarationProvider } from './pt-declaration-provider';
import { buildSuperPdpEReportingAdapter } from './superpdp-ereporting-adapter';
import { buildTransportCopyDeclarationProvider } from './transport-copy-declaration-provider';
import { buildUnsupportedEReportingAdapter } from './unsupported-ereporting-adapter';
import type { TransportRegistry } from '../../transports/transport-registry';

export function buildDeclarationProviderRegistry(
  channelCredentials: ChannelCredentialsService,
  transports?: TransportRegistry,
): DeclarationProviderRegistry {
  const registry = new DeclarationProviderRegistry();
  registry.register(buildPtAtDeclarationProvider({ channelCredentials }));

  // The French accredited-platform channel (CGI art. 290/290 A). The provider id names the legal
  // channel, never a vendor: `operators/` decides which connected operator can discharge it and
  // `EReportingAdapterRegistry` decides which API this build speaks.
  const adapters = new EReportingAdapterRegistry();
  adapters.register(buildSuperPdpEReportingAdapter({ channelCredentials }));
  adapters.register(buildBillitEReportingAdapter({ channelCredentials }));
  adapters.register(
    buildUnsupportedEReportingAdapter(
      IOPOLE_PROVIDER_ID,
      'Iopole is connected, but its published API (OpenAPI read on the preproduction host) has no ' +
        'e-reporting route, so nothing was declared. Declare on the platform side or connect an ' +
        'operator whose e-reporting API is confirmed.',
    ),
  );
  adapters.register(
    buildUnsupportedEReportingAdapter(
      INVOPOP_PROVIDER_ID,
      'Invopop is connected, but its e-reporting runs through a per-company reporting workflow and ' +
        'GOBL documents carrying the Flow 10 add-on, which this build does not configure, so nothing ' +
        'was declared. Declare on the platform side or connect another operator.',
    ),
  );
  registry.register(buildFrenchPaDeclarationProvider({ channelCredentials, adapters }));
  registry.register(buildTransportCopyDeclarationProvider({ channelCredentials, transports }));

  return registry;
}
