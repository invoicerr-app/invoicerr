import { DocumentActionDescriptor, DocumentFieldDescriptor } from './types';

/** One choice of the "download-xml" action's `syntax` select. */
export type XmlSyntaxOption = NonNullable<DocumentFieldDescriptor['options']>[number];

/**
 * The syntaxes every invoice-like type offers in "download-xml", under the same labels. The national
 * schemas (FA(3), FatturaPA) are NOT here: which of them a type offers, and under which label, is
 * that type's own decision (see invoice.descriptor.ts and credit-note.descriptor.ts).
 */
export const XML_SYNTAX_CII: XmlSyntaxOption = {
  value: 'cii',
  label: 'CII (UN/CEFACT Cross Industry Invoice)',
};
export const XML_SYNTAX_UBL: XmlSyntaxOption = { value: 'ubl', label: 'UBL 2.1' };
export const XML_SYNTAX_FACTURX: XmlSyntaxOption = {
  value: 'facturx',
  label: 'Factur-X (PDF/A-3 with embedded CII)',
};
export const XML_SYNTAX_PEPPOL_BIS: XmlSyntaxOption = {
  value: 'peppol-bis',
  label: 'Peppol BIS Billing 3.0',
};
export const XML_SYNTAX_XRECHNUNG: XmlSyntaxOption = {
  value: 'xrechnung',
  label: 'XRechnung 3.0 (KoSIT, Germany)',
};

/**
 * Builds the "download-xml" action: a plain GET (documents.service.ts#downloadDocumentFormat), never
 * `runAction`, with a single required `syntax` select and no `transitions` of its own. Each caller
 * passes its own statuses and its own syntax list, so the built action is exactly the object the
 * descriptor used to declare inline.
 */
export function downloadXmlAction(input: {
  availableWhen: string[];
  syntaxOptions: XmlSyntaxOption[];
}): DocumentActionDescriptor {
  return {
    id: 'download-xml',
    label: 'Download normalized XML',
    availableWhen: input.availableWhen,
    params: [
      {
        key: 'syntax',
        kind: 'select',
        label: 'Syntax',
        required: true,
        // A copy per call: no two descriptors ever share the same option objects.
        options: input.syntaxOptions.map((option) => ({ ...option })),
      },
    ],
  };
}
