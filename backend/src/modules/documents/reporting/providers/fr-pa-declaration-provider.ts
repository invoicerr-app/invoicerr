/**
 * The French accredited-platform (PA) declaration channel  -  the ONE legal channel France's
 * e-reporting obligation names (CGI art. 290: "transmises [...] par la plateforme agréée choisie par
 * la personne assujettie"). It is deliberately named after the channel, never after an operator:
 * SuperPDP is only the first adapter behind it, and Iopole, Billit or Invopop become one catalogue
 * flag plus one adapter, never a new provider id and never a vendor name in a country file.
 *
 * The provider does two things:
 * 1. resolve WHICH connected operator the company chose, from `operators/` (`capabilities.eReporting`)
 *    and the company's own active channel rows;
 * 2. delegate to that transport's adapter.
 *
 * No connected operator, no adapter, or no usable credential is `ChannelNotConnectedError`: the
 * runner journals `report:blocked` with its reason and never retries it. A declaration is never
 * silently skipped because a channel is missing.
 */
import { ChannelCredentialsService } from '@/modules/company/channels/channels.service';

import { resolveCompanyCountryCode, resolveCompanyProfile } from '../../country-policy/country-policy';
import { defaultOperatorCatalog, OperatorCatalog } from '../../operators/registry';
import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import {
  DeclarationProvider,
  DeclaredInvoice,
  DeclaredPayment,
  DeclarationResult,
} from '../declaration-provider';
import { EReportingAdapterRegistry } from '../ereporting-adapter';

export const FRENCH_PA_PROVIDER_ID = 'fr-pa';

export interface FrenchPaDeclarationProviderDeps {
  channelCredentials: ChannelCredentialsService;
  adapters: EReportingAdapterRegistry;
  operators?: OperatorCatalog;
}

export function buildFrenchPaDeclarationProvider(deps: FrenchPaDeclarationProviderDeps): DeclarationProvider {
  const operators = deps.operators ?? defaultOperatorCatalog;

  /**
   * The first active channel whose operator offering declares `capabilities.eReporting` for this
   * company's own country. A connected transport with no catalogued e-reporting capability is not a
   * candidate; an active candidate with no adapter in this build is a NAMED refusal, never a fallback
   * to another vendor the company did not choose.
   */
  async function resolveAdapter(companyId: string) {
    const [channels, countryCode, profile] = await Promise.all([
      deps.channelCredentials.listCompanyChannels(companyId),
      resolveCompanyCountryCode(companyId),
      resolveCompanyProfile(companyId),
    ]);

    const candidates = channels.filter((channel) => channel.isActive);
    let unsupportedReason: string | undefined;
    for (const channel of candidates) {
      const matches = operators.matchesForTransportId(channel.providerId);
      const countryMatches = matches.filter(
        (match) => !countryCode || match.offering.countries.includes(countryCode),
      );
      const offering = countryMatches.find((match) => match.offering.capabilities.eReporting);
      if (!offering) {
        // A connected platform whose e-reporting API is unconfirmed is a NAMED refusal, but only when
        // no other connected operator can declare.
        const reason = deps.adapters.resolve(channel.providerId)?.unsupportedReason;
        if (reason && countryMatches.length > 0) unsupportedReason ??= reason;
        continue;
      }

      const adapter = deps.adapters.resolve(channel.providerId);
      if (!adapter) {
        throw new ChannelNotConnectedError(
          FRENCH_PA_PROVIDER_ID,
          `The connected operator "${offering.operator.name}" declares e-reporting support, but this ` +
            'build has no adapter for its API. Nothing was declared; connect an operator this ' +
            'version can speak to, or upgrade.',
        );
      }
      return { adapter, profile };
    }

    if (unsupportedReason) throw new ChannelNotConnectedError(FRENCH_PA_PROVIDER_ID, unsupportedReason);
    throw new ChannelNotConnectedError(
      FRENCH_PA_PROVIDER_ID,
      'No connected operator can declare e-reporting for this company. Connect an accredited ' +
        'platform in company settings (Channels) first.',
    );
  }

  /** The platform's declaration schedule depends on these two facts; send them before declaring so a
   *  changed regime is never applied one declaration late. */
  async function syncProfile(
    adapter: Awaited<ReturnType<typeof resolveAdapter>>['adapter'],
    companyId: string,
    profile: Record<string, string>,
  ): Promise<void> {
    if (!adapter.syncCompanyProfile) return;
    // Nothing to push until the company has answered its regime; the platform keeps its current one.
    if (!profile.vatRegime) return;
    await adapter.syncCompanyProfile(companyId, {
      vatRegime: profile.vatRegime,
      vatOnDebits: profile.vatDebitsOption === 'EXERCISED',
    });
  }

  return {
    providerId: FRENCH_PA_PROVIDER_ID,

    async declare(companyId: string, invoice: DeclaredInvoice): Promise<DeclarationResult> {
      const { adapter, profile } = await resolveAdapter(companyId);
      await syncProfile(adapter, companyId, profile);
      return adapter.declareTransaction(companyId, invoice);
    },

    async declarePayment(companyId: string, payment: DeclaredPayment): Promise<DeclarationResult> {
      const { adapter, profile } = await resolveAdapter(companyId);
      await syncProfile(adapter, companyId, profile);
      return adapter.declarePayment(companyId, payment);
    },

    async syncCompanyProfile(companyId: string): Promise<void> {
      try {
        const { adapter, profile } = await resolveAdapter(companyId);
        await syncProfile(adapter, companyId, profile);
      } catch (error) {
        // Nothing connected yet: the next declaration syncs the profile instead of failing a save.
        if (error instanceof ChannelNotConnectedError) return;
        throw error;
      }
    },
  };
}
