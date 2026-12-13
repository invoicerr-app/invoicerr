import { buildCreditNoteDescriptor } from './credit-note.descriptor';
import { buildInvoiceDescriptor } from './invoice.descriptor';
import { DocumentTypeDescriptor } from './types';

/**
 * shared-actions.ts#downloadXmlAction replaced two inline "download-xml" declarations (SonarCloud
 * duplicated block between invoice.descriptor.ts and credit-note.descriptor.ts). These literals are
 * the objects both descriptors declared before that change: the built action must stay deep-equal.
 */
function downloadXml(descriptor: DocumentTypeDescriptor) {
  return descriptor.actions.find((action) => action.id === 'download-xml');
}

const SYNTAX_PARAM = { key: 'syntax', kind: 'select', label: 'Syntax', required: true };

describe('downloadXmlAction keeps each descriptor action unchanged', () => {
  it('builds the invoice action, FA(3) included', () => {
    expect(downloadXml(buildInvoiceDescriptor())).toStrictEqual({
      id: 'download-xml',
      label: 'Download normalized XML',
      availableWhen: ['sending', 'sent', 'send_failed'],
      params: [
        {
          ...SYNTAX_PARAM,
          options: [
            { value: 'cii', label: 'CII (UN/CEFACT Cross Industry Invoice)' },
            { value: 'ubl', label: 'UBL 2.1' },
            { value: 'facturx', label: 'Factur-X (PDF/A-3 with embedded CII)' },
            { value: 'fa3', label: 'FA(3) \u2014 Polish KSeF national schema' },
            { value: 'fatturapa', label: 'FatturaPA \u2014 Italian SdI national schema' },
            { value: 'peppol-bis', label: 'Peppol BIS Billing 3.0' },
            { value: 'xrechnung', label: 'XRechnung 3.0 (KoSIT, Germany)' },
          ],
        },
      ],
    });
  });

  it('builds the credit note action, without FA(3) (issue #472)', () => {
    expect(downloadXml(buildCreditNoteDescriptor())).toStrictEqual({
      id: 'download-xml',
      label: 'Download normalized XML',
      availableWhen: ['sending', 'sent', 'send_failed'],
      params: [
        {
          ...SYNTAX_PARAM,
          options: [
            { value: 'cii', label: 'CII (UN/CEFACT Cross Industry Invoice)' },
            { value: 'ubl', label: 'UBL 2.1' },
            { value: 'facturx', label: 'Factur-X (PDF/A-3 with embedded CII)' },
            { value: 'fatturapa', label: 'FatturaPA - Italian SdI national schema' },
            { value: 'peppol-bis', label: 'Peppol BIS Billing 3.0' },
            { value: 'xrechnung', label: 'XRechnung 3.0 (KoSIT, Germany)' },
          ],
        },
      ],
    });
  });

  it('never shares option objects between the two descriptors', () => {
    const invoiceOptions = downloadXml(buildInvoiceDescriptor())?.params?.[0].options ?? [];
    const creditNoteOptions = downloadXml(buildCreditNoteDescriptor())?.params?.[0].options ?? [];
    expect(invoiceOptions[0]).not.toBe(creditNoteOptions[0]);
  });
});
