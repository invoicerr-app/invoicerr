import { extractReceivedInvoiceFields } from '../received-invoices/extraction';
import { readInboundFile } from '../received-invoices/storage';

/** The lines and the document kind read from a structured supplier file are the supplier's own and
 *  stay read-only: they are re-read from the stored file on every save, so an edited copy sent by the
 *  form never lands. An unknown type code leaves the kind to the user. */
export async function withSupplierFileFacts(
  companyId: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { linesFromSupplierXml: _lines, documentKindFromSupplierXml: _kind, ...rest } = data;
  const fileRef = typeof data.fileRef === 'string' ? data.fileRef : undefined;
  if (!fileRef) return rest;
  const mime = typeof data.fileMime === 'string' ? data.fileMime : 'application/octet-stream';
  const fileName = typeof data.fileName === 'string' ? data.fileName : '';
  const bytes = await readInboundFile(companyId, fileRef, mime);
  if (!bytes) return rest;
  const { syntax, fields } = await extractReceivedInvoiceFields(bytes, mime, fileName);
  if (!syntax) return rest;
  const { lines, documentKind, documentTypeCode } = fields;
  return {
    ...rest,
    ...(lines?.length ? { lines, linesFromSupplierXml: true } : {}),
    ...(documentKind ? { documentKind, documentKindFromSupplierXml: true } : {}),
    ...(documentTypeCode ? { documentTypeCode } : {}),
  };
}
