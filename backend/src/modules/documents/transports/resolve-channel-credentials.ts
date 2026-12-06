import { NotImplementedException } from '@nestjs/common';

import { logger } from '@/logger/logger.service';
import {
  ChannelCredentialsService,
  ResolvedChannelConfig,
} from '@/modules/company/channels/channels.service';

/**
 * This company's active channel config for `providerId`, parsed by `parse`, or `null` when the channel
 * is not connected or `parse` rejects its config as incomplete. The transports go through
 * `requireChannelCredentials` below; the status pollers and the e-reporting adapter call this directly
 * and keep their own "not connected" handling (`ChannelNotConnectedError`).
 */
export async function resolveChannelCredentials<T>(
  svc: Pick<ChannelCredentialsService, 'resolveActive'>,
  companyId: string,
  providerId: string,
  parse: (resolved: ResolvedChannelConfig) => T | null,
): Promise<T | null> {
  const resolved = await svc.resolveActive(companyId, providerId);
  return resolved ? parse(resolved) : null;
}

/**
 * The transports' "not connected" check: the parsed config, or a warning logged as
 * `<label> transport blocked: ...` and a `NotImplementedException` carrying the transport's own
 * `message` when the channel is not connected or its config is incomplete.
 */
export async function requireChannelCredentials<T>(
  svc: Pick<ChannelCredentialsService, 'resolveActive'>,
  companyId: string,
  providerId: string,
  parse: (resolved: ResolvedChannelConfig) => T | null,
  label: string,
  message: string,
): Promise<T> {
  const credentials = await resolveChannelCredentials(svc, companyId, providerId, parse);
  if (!credentials) {
    logger.warn(`${label} transport blocked: channel not connected (or incomplete config)`, {
      category: 'documents',
      details: { companyId },
    });
    throw new NotImplementedException(message);
  }
  return credentials;
}
