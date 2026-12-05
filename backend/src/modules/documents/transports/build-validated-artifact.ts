import { BadRequestException } from '@nestjs/common';

import { withIssuedBuyerIdentifiers } from '../buyer-identifiers/frozen-buyer-identifiers';
import { DocumentFormatBuildResult, DocumentFormatProvider } from '../formats/format-provider';
import { clientToFormatParty, companyToFormatParty } from '../formats/party-snapshot';
import type { loadSenderAndBuyer } from './load-sender-and-buyer';
import type { DocumentTransportContext, formatBuildInputOf } from './transport-registry';

type SenderAndBuyer = Awaited<ReturnType<typeof loadSenderAndBuyer>>;

/**
 * Builds the format artifact a transport is about to deposit and refuses it, with a 400 naming the
 * validation errors, when it fails its own format's validation: an invalid artifact is never deposited,
 * the same gate `documents.service.ts#downloadDocumentFormat` enforces for a manual download.
 *
 * The buyer is snapshotted with the identifiers frozen at issue (`withIssuedBuyerIdentifiers`).
 * `invalidMessage` is the transport's own refusal text, e.g. "Cannot deposit to PDP: ...".
 */
export async function buildValidatedArtifact(
  provider: DocumentFormatProvider,
  buildInput: ReturnType<typeof formatBuildInputOf>,
  company: SenderAndBuyer['company'],
  client: SenderAndBuyer['client'],
  ctx: DocumentTransportContext,
  invalidMessage: string,
): Promise<DocumentFormatBuildResult> {
  const result = await provider.build(
    buildInput.descriptor,
    buildInput.document,
    companyToFormatParty(company),
    clientToFormatParty(withIssuedBuyerIdentifiers(client, ctx.document)),
    ctx.companyId,
    buildInput.options,
  );
  if (!result.validation.valid) {
    throw new BadRequestException({ message: invalidMessage, errors: result.validation.errors });
  }
  return result;
}
