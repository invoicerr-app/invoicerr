import { ServerMessage, serverMessage } from '../messages/server-message';

/** `data.documentTypeWarnings`: the file states a type code nobody recognizes, and no kind was chosen. */
export function documentTypeWarnings(data: Record<string, unknown>): ServerMessage[] {
  const code = data.documentTypeCode;
  if (typeof code !== 'string' || !code || data.documentKind) return [];
  return [serverMessage('documents.messages.receivedInvoices.unknownDocumentType', { code })];
}
