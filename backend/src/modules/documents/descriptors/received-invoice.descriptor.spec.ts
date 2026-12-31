import { buildInvoiceDescriptor } from './invoice.descriptor';
import { DocumentTypeRegistry } from './type-registry';
import { buildReceivedInvoiceDescriptor } from './received-invoice.descriptor';

/**
 * The descriptor's own shape, independent of DocumentsService wiring (that side
 * is documents.service.received-invoice.spec.ts's job). The one thing every descriptor spec in this
 * module proves first: registering it does not throw — i.e. it passes `validateLifecycle`
 * (descriptors/lifecycle.ts), called by `DocumentTypeRegistry.register()`.
 */
describe('received-invoice.descriptor — passes validateLifecycle and has the declared shape', () => {
  it('registers without throwing — the lifecycle declaration is internally consistent', () => {
    const registry = new DocumentTypeRegistry();
    expect(() => registry.register(buildReceivedInvoiceDescriptor())).not.toThrow();
  });

  it('declares exactly three statuses, starting at "received" — no "draft" exists for this type', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    expect(descriptor.statuses?.map((s) => s.id)).toEqual(['received', 'approved', 'rejected']);
    expect(descriptor.initialStatus).toBe('received');
  });

  it('sets no floor on the supplier figures, while our own invoice lines keep theirs (#1545)', () => {
    const floors = (descriptor: ReturnType<typeof buildReceivedInvoiceDescriptor>) =>
      descriptor.fields
        .flatMap((f) => [f, ...(f.key === 'lines' ? (f.fields ?? []) : [])])
        .filter((f) => ['netAmount', 'vatAmount', 'grossAmount', 'quantity', 'unitPrice'].includes(f.key))
        .map((f) => [f.key, f.min]);

    expect(floors(buildReceivedInvoiceDescriptor()).every(([, min]) => min === undefined)).toBe(true);
    expect(floors(buildInvoiceDescriptor())).toEqual(
      expect.arrayContaining([
        ['quantity', 0],
        ['unitPrice', 0],
      ]),
    );
  });

  it('declares no numbering — a received invoice is never assigned OUR sequence', () => {
    expect(buildReceivedInvoiceDescriptor().numbering).toBeUndefined();
  });

  it('declares no email template — this type structurally never sends', () => {
    expect(buildReceivedInvoiceDescriptor().email).toBeUndefined();
  });

  it('declares no usesLegalMentions — BG-1 statutory mentions are an issuance concern', () => {
    expect(buildReceivedInvoiceDescriptor().usesLegalMentions).toBeUndefined();
  });

  it('every field is optional — a plain scanned PDF must still be recordable with everything blank', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    for (const field of descriptor.fields) {
      expect(field.required).not.toBe(true);
    }
  });

  it('declares the twelve expected business fields, no fewer, no more, including "purchaseOrder"', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    expect(descriptor.fields.map((f) => f.key).sort()).toEqual(
      [
        'documentKind',
        'supplier',
        'supplierClient',
        'supplierNumber',
        'purchaseOrder',
        'issueDate',
        'dueDate',
        'currency',
        'netAmount',
        'vatAmount',
        'grossAmount',
        'lines',
      ].sort(),
    );
  });

  it('"purchaseOrder" is an optional reference to the "purchase-order" entity', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    const purchaseOrder = descriptor.fields.find((f) => f.key === 'purchaseOrder');
    expect(purchaseOrder?.kind).toBe('reference');
    expect(purchaseOrder?.entity).toBe('purchase-order');
    expect(purchaseOrder?.required).toBe(false);
  });

  it('"supplierClient" is a reference to the dedicated "supplier" entity, never "client" (the billable picker)', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    const supplierClient = descriptor.fields.find((f) => f.key === 'supplierClient');
    expect(supplierClient?.kind).toBe('reference');
    expect(supplierClient?.entity).toBe('supplier');
    expect(supplierClient?.required).toBe(false);
  });

  it('"lines" has the same subfields as an invoice line, none required, no min', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    const lines = descriptor.fields.find((f) => f.key === 'lines');
    const invoiceLines = buildInvoiceDescriptor().fields.find((f) => f.key === 'lines');
    expect(lines?.kind).toBe('array');
    expect(lines?.required).toBe(false);
    expect(lines?.min).toBeUndefined();
    expect(lines?.fields?.map((f) => f.key)).toEqual(invoiceLines?.fields?.map((f) => f.key));
    expect(lines?.fields?.some((f) => f.required)).toBe(false);
  });

  it('"lines[].vatRate" never uses this company\'s own VAT-rate catalog — the supplier\'s rate may be foreign', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    const lines = descriptor.fields.find((f) => f.key === 'lines');
    const vatRate = lines?.fields?.find((f) => f.key === 'vatRate');
    expect(vatRate?.kind).toBe('select');
    expect(vatRate?.usesVatRateCatalog).toBeUndefined();
    expect(vatRate?.allowCustomValue).toBe(true);
    expect(vatRate?.options).toEqual([]);
  });

  it('never declares fileRef/fileName/fileMime as fields — they are system data, not user-typed', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    const keys = descriptor.fields.map((f) => f.key);
    expect(keys).not.toContain('fileRef');
    expect(keys).not.toContain('fileName');
    expect(keys).not.toContain('fileMime');
  });

  it('the "supplier" field is a plain text field, not a reference to the client entity', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    const supplier = descriptor.fields.find((f) => f.key === 'supplier');
    expect(supplier?.kind).toBe('text');
    expect(supplier?.entity).toBeUndefined();
  });

  it('declares "dashboard" as its only contribution — no "statistics"', () => {
    expect(buildReceivedInvoiceDescriptor().contributions).toEqual(['dashboard']);
  });

  it('declares the five actions, "reject" requiring a reason and "record-payment" only once "approved"', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    expect(descriptor.actions.map((a) => a.id)).toEqual([
      'receive',
      'approve',
      'reject',
      'record-payment',
      'delete',
    ]);
    const reject = descriptor.actions.find((a) => a.id === 'reject');
    expect(reject?.params?.map((p) => p.key)).toEqual(['reason']);
    expect(reject?.params?.[0]?.required).toBe(true);
    const recordPayment = descriptor.actions.find((a) => a.id === 'record-payment');
    expect(recordPayment?.availableWhen).toEqual(['approved']);
    expect(recordPayment?.transitions).toBeUndefined();
    expect(recordPayment?.params?.map((p) => p.key)).toEqual([
      'amount',
      'currency',
      'paidAt',
      'method',
      'note',
    ]);
  });

  it('listItem leads with supplier/supplierNumber, then kind/issueDate/grossAmount/linked supplier', () => {
    const descriptor = buildReceivedInvoiceDescriptor();
    expect(descriptor.listItem).toEqual({
      titleFields: ['supplier', 'supplierNumber'],
      secondaryFields: ['documentKind', 'issueDate', 'grossAmount', 'supplierClient'],
    });
  });
});

describe('received-invoice.descriptor: catalog assist on lines', () => {
  const lines = () => buildReceivedInvoiceDescriptor().fields.find((f) => f.key === 'lines');

  it('prefills description, unit price and VAT rate from the article catalog', () => {
    expect(lines()?.prefillFrom).toEqual({
      entity: 'article',
      map: { description: 'name', unitPrice: 'unitPrice', vatRate: 'vatRate' },
    });
  });

  it('never maps articleId, so a received invoice line cannot be attributed to stock', () => {
    expect(Object.keys(lines()?.prefillFrom?.map ?? {})).not.toContain('articleId');
  });
});
