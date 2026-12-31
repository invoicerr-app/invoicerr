/**
 * KSeF code 440 ("duplicate invoice") is not a verdict on the invoice by itself: when the answer to a
 * deposit is lost, the next attempt is refused because the first one was received. The original
 * invoice KSeF names tells the two cases apart.
 */
import { InvoiceStatusResponse, KsefClient } from '../../transports/ksef/ksef-client';
import { sha256base64 } from '../../transports/ksef/ksef-crypto';
import { RawAuthorityEvent } from '../authority-status-poller';

export const KSEF_DUPLICATE_CODE = 440;

/** Neither terminal nor a rejection: the next sweep tries to read the original again. */
export const KSEF_DUPLICATE_UNVERIFIED_STATUS = 'pl:440-unverified';

export async function resolveKsefDuplicate(
  client: KsefClient,
  accessToken: string,
  response: InvoiceStatusResponse,
  rejection: RawAuthorityEvent,
): Promise<RawAuthorityEvent> {
  const originalKsefNumber = response.status.extensions?.originalKsefNumber;
  if (!originalKsefNumber || !response.invoiceHash) {
    return toVerify(rejection, 'KSeF did not say which invoice it already holds');
  }

  let originalXml: string;
  try {
    originalXml = await client.getInvoiceByKsefNumber(accessToken, originalKsefNumber);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toVerify(rejection, `the invoice ${originalKsefNumber} could not be read (${message})`);
  }
  if (!originalXml) return toVerify(rejection, `the invoice ${originalKsefNumber} came back empty`);

  // `invoiceHash` is the digest of the XML this deposit sent.
  if (sha256base64(originalXml) !== response.invoiceHash) {
    return {
      ...rejection,
      reason: `${rejection.reason}; KSeF holds a different invoice under this number (${originalKsefNumber})`,
    };
  }

  return {
    statusCode: 'pl:200',
    statusText: 'Accepted: KSeF had already received this invoice',
    observedAt: rejection.observedAt,
    // `ksefNumber` is where a later correction reads the original's number from.
    rawPayload: { ...response, ksefNumber: originalKsefNumber },
  };
}

function toVerify(rejection: RawAuthorityEvent, cause: string): RawAuthorityEvent {
  return {
    ...rejection,
    statusCode: KSEF_DUPLICATE_UNVERIFIED_STATUS,
    statusText: 'To verify in KSeF',
    reason:
      `KSeF refused this deposit as a duplicate, and ${cause}. ` +
      'Check it in KSeF before issuing the invoice again.',
  };
}
