/**
 * The adapter of a platform whose e-reporting API this build cannot speak: it is registered so a
 * company connected to that platform gets a `report:blocked` that names what is missing, never a
 * generic "no operator" and never a guessed endpoint.
 */
import { ChannelNotConnectedError } from '../../conformity/authority-status-poller';
import { EReportingAdapter } from '../ereporting-adapter';
import { FRENCH_PA_PROVIDER_ID } from './fr-pa-declaration-provider';

export function buildUnsupportedEReportingAdapter(transportId: string, reason: string): EReportingAdapter {
  const refuse = async (): Promise<never> => {
    throw new ChannelNotConnectedError(FRENCH_PA_PROVIDER_ID, reason);
  };
  return {
    transportId,
    unsupportedReason: reason,
    declareTransaction: refuse,
    declarePayment: refuse,
  };
}
