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

/** The download-xml action both descriptors declared, around the syntax list each one owns. */
function expectedAction(availableWhen: string[], options: { value: string; label: string }[]) {
  return {
    id: 'download-xml',
    label: 'Download normalized XML',
    availableWhen,
    params: [{ key: 'syntax', kind: 'select', label: 'Syntax', required: true, options }],
  };
}

const CII = { value: 'cii', label: 'CII (UN/CEFACT Cross Industry Invoice)' };
const UBL = { value: 'ubl', label: 'UBL 2.1' };
const FACTURX = { value: 'facturx', label: 'Factur-X (PDF/A-3 with embedded CII)' };
const PEPPOL_BIS = { value: 'peppol-bis', label: 'Peppol BIS Billing 3.0' };
const XRECHNUNG = { value: 'xrechnung', label: 'XRechnung 3.0 (KoSIT, Germany)' };
const ISSUED = ['sending', 'sent', 'send_failed'];

describe('downloadXmlAction keeps each descriptor action unchanged', () => {
  it('builds the invoice action, FA(3) included', () => {
    const expected = expectedAction(
      ['validated', ...ISSUED],
      [
        CII,
        UBL,
        FACTURX,
        { value: 'fa3', label: 'FA(3) \u2014 Polish KSeF national schema' },
        { value: 'fatturapa', label: 'FatturaPA \u2014 Italian SdI national schema' },
        PEPPOL_BIS,
        XRECHNUNG,
      ],
    );
    expect(downloadXml(buildInvoiceDescriptor())).toStrictEqual(expected);
  });

  it('builds the credit note action, without FA(3) (issue #472)', () => {
    const expected = expectedAction(
      ISSUED,
      [
        CII,
        UBL,
        FACTURX,
        { value: 'fatturapa', label: 'FatturaPA - Italian SdI national schema' },
        PEPPOL_BIS,
        XRECHNUNG,
      ],
    );
    expect(downloadXml(buildCreditNoteDescriptor())).toStrictEqual(expected);
  });

  it('never shares option objects between the two descriptors', () => {
    const invoiceOptions = downloadXml(buildInvoiceDescriptor())?.params?.[0].options ?? [];
    const creditNoteOptions = downloadXml(buildCreditNoteDescriptor())?.params?.[0].options ?? [];
    expect(invoiceOptions[0]).not.toBe(creditNoteOptions[0]);
  });
});
