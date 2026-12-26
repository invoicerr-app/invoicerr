/**
 * Used to pin an "empty, on purpose" state — see all.ts's own header for why that changed: France
 * shipped the first real field overlay (`supplyType` on `invoice.lines`, for BT-23); Germany
 * ("Peppol/Allemagne") is the SECOND, adding a document-level `buyerReference`
 * (BT-10 / Leitweg-ID) for `formats/xrechnung-provider.ts`'s own BR-DE-15. Poland is the THIRD,
 * adding a document-level `correctionReason`, conditionally required once `correctsInvoiceId`
 * (invoice.descriptor.ts's own trunk field) names the invoice being corrected — see
 * `data/pl.json`'s own header for the full "legally optional, product-required" distinction. Italy
 * and Portugal arrived with the pass that extended `lines[].supplyType` past France to all five
 * wired countries, so this file now also pins what that pass guarantees: the supply-type field is
 * BYTE-IDENTICAL in every one of them (same key, kind, label, options, optionality), because what
 * reads it branches on a Directive 2006/112/EC distinction that binds every member state the same
 * way — see each country file's own `notes` for the national text it cites. This file pins the NEW
 * state the same way the old one pinned the empty one and then the FR/DE-only one, so whoever adds
 * a SIXTH country's file has to update the one place asserting what is shipped, same discipline
 * either way.
 */
import { defaultCatalog } from '../../domestic-reverse-charge/registry';
import { applyFieldOverlay } from '../apply-overlay';
import { DocumentFieldDescriptor } from '../../descriptors/types';
import { validateAgainstDescriptor } from '../../descriptors/validate';
import { FieldKindRegistry, registerCoreFieldKinds } from '../../descriptors/field-kinds';
import { ALL_COUNTRY_FIELD_OVERLAY_FILES } from './all';

const TRUNK_LINES_FIELD: DocumentFieldDescriptor = {
  key: 'lines',
  kind: 'array',
  label: 'Lines',
  fields: [{ key: 'description', kind: 'text', label: 'Designation' }],
};

const TRUNK_INVOICE_FIELDS: DocumentFieldDescriptor[] = [
  { key: 'client', kind: 'reference', label: 'Client', entity: 'client' },
  { key: 'correctsInvoiceId', kind: 'reference', label: 'Corrects invoice', entity: 'invoice' },
  TRUNK_LINES_FIELD,
];

/** The five wired countries — `lines[].supplyType` is declared by every one of them. */
const SUPPLY_TYPE_COUNTRIES = ['DE', 'FR', 'IT', 'PL', 'PT'] as const;

function supplyTypeFieldOf(countryCode: string) {
  const file = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === countryCode)!;
  const operations = file.overlays.find((o) => o.typeId === 'invoice')!.operations;
  const applied = applyFieldOverlay([TRUNK_LINES_FIELD], operations);
  return applied.find((f) => f.key === 'lines')!.fields!.find((f) => f.key === 'supplyType');
}

const LINE_DOCUMENT_TYPES = ['invoice', 'quote', 'credit-note', 'received-invoice'];

const REVERSE_CHARGE_KEY = 'domesticReverseChargeCategory';

type Operations = (typeof ALL_COUNTRY_FIELD_OVERLAY_FILES)[number]['overlays'][number]['operations'];

function isReverseChargeAdd(op: Operations[number]) {
  return op.op === 'add' && op.field.key === REVERSE_CHARGE_KEY;
}

/** The operations without the reverse charge's help text, which a quote words differently. */
function withoutReverseChargeHelp(operations: Operations) {
  return operations.map((op) =>
    op.op === 'add' && isReverseChargeAdd(op)
      ? { ...op, field: { ...op.field, helpText: undefined, helpTextKey: undefined } }
      : op,
  );
}

/** Every non-invoice overlay adds the invoice's own line operations, so a line keeps its fields from one
 *  document to the next. A received invoice gets no reverse charge field: nothing reads it there. */
function expectSameLineOverlays(file: (typeof ALL_COUNTRY_FIELD_OVERLAY_FILES)[number]) {
  const invoiceLineOps = file.overlays
    .find((o) => o.typeId === 'invoice')!
    .operations.filter((op) => op.path === 'lines');
  for (const overlay of file.overlays.filter((o) => o.typeId !== 'invoice')) {
    const expected =
      overlay.typeId === 'received-invoice'
        ? invoiceLineOps.filter((op) => !isReverseChargeAdd(op))
        : invoiceLineOps;
    expect(withoutReverseChargeHelp(overlay.operations), overlay.typeId).toEqual(
      withoutReverseChargeHelp(expected),
    );
  }
}

describe('country-fields/data — five countries ship a real overlay', () => {
  it('ships exactly the five wired countries today', () => {
    expect(ALL_COUNTRY_FIELD_OVERLAY_FILES.map((f) => f.countryCode).sort()).toEqual([
      'DE',
      'FR',
      'IT',
      'PL',
      'PT',
    ]);
  });

  it.each(SUPPLY_TYPE_COUNTRIES)(
    "%s adds an OPTIONAL 'select' supplyType subfield to invoice.lines, GOODS/SERVICES only",
    (countryCode) => {
      const supplyType = supplyTypeFieldOf(countryCode)!;

      expect(supplyType).toBeDefined();
      expect(supplyType.kind).toBe('select');
      expect(supplyType.required).toBeFalsy();
      expect(supplyType.options?.map((o) => o.value).sort()).toEqual(['GOODS', 'SERVICES']);
      // DIGITAL is deliberately absent from every one of them: `tax/resolve-invoice-tax.ts` narrows a
      // stored value to GOODS/SERVICES, so a third option would be discarded on the way in.
      expect(supplyType.options).toHaveLength(2);
    },
  );

  // Issue #1311: the options are the keys of the country's own domestic reverse-charge catalogue.
  it('PT offers on a line exactly the domestic reverse-charge categories it catalogues', () => {
    const file = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'PT')!;
    const operations = file.overlays.find((o) => o.typeId === 'invoice')!.operations;
    const field = applyFieldOverlay([TRUNK_LINES_FIELD], operations)
      .find((f) => f.key === 'lines')!
      .fields!.find((f) => f.key === 'domesticReverseChargeCategory')!;

    expect(field.required).toBeFalsy();
    expect(field.options?.map((o) => o.value)).toEqual(defaultCatalog.categoriesFor('PT').map((c) => c.key));
  });

  it('PT offers the reverse charge on invoices, quotes and credit notes, not on received invoices', () => {
    const file = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'PT')!;
    const carriers = file.overlays.filter((o) => o.operations.some(isReverseChargeAdd));
    expect(carriers.map((o) => o.typeId)).toEqual(['invoice', 'quote', 'credit-note']);

    const helpTextKeyOf = (typeId: string) => {
      const op = carriers.find((o) => o.typeId === typeId)!.operations.find(isReverseChargeAdd)!;
      return op.op === 'add' ? op.field.helpTextKey : undefined;
    };
    expect(helpTextKeyOf('quote')).toBe(`documents.countryFields.${REVERSE_CHARGE_KEY}.quoteHelpText`);
    expect(helpTextKeyOf('credit-note')).toBe(helpTextKeyOf('invoice'));
  });

  it('the supply-type field is the SAME field in all five — only the help text may name a national consequence', () => {
    // The point of the assertion: a directive-level distinction (Directive 2006/112/EC arts. 33(a)
    // and 45, see each file's own `notes`) must not silently become five slightly different controls.
    const shapes = SUPPLY_TYPE_COUNTRIES.map((countryCode) => {
      const field = supplyTypeFieldOf(countryCode)!;
      return JSON.stringify({
        key: field.key,
        kind: field.kind,
        label: field.label,
        labelKey: field.labelKey,
        required: field.required ?? false,
        options: field.options,
      });
    });
    expect(new Set(shapes).size).toBe(1);
  });

  it('every country gives quotes, credit notes and received invoices the same line overlay as its invoices', () => {
    for (const file of ALL_COUNTRY_FIELD_OVERLAY_FILES.filter((f) => f.overlays.length > 0)) {
      expect(file.overlays.map((o) => o.typeId).sort(), file.countryCode).toEqual(
        [...LINE_DOCUMENT_TYPES].sort(),
      );
      expectSameLineOverlays(file);
    }
  });

  it('France gives every document with lines the same line fields, and touches nothing else', () => {
    const fr = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'FR')!;
    expect(fr.overlays.map((o) => o.typeId)).toEqual(LINE_DOCUMENT_TYPES);
    expectSameLineOverlays(fr);
  });

  it("adds an OPTIONAL top-level 'text' buyerReference field to invoice (BT-10 / Leitweg-ID)", () => {
    const de = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'DE')!;
    const operations = de.overlays.find((o) => o.typeId === 'invoice')!.operations;

    const applied = applyFieldOverlay(TRUNK_INVOICE_FIELDS, operations);
    const buyerReference = applied.find((f) => f.key === 'buyerReference')!;

    expect(buyerReference).toBeDefined();
    expect(buyerReference.kind).toBe('text');
    expect(buyerReference.required).toBeFalsy();
    // Document-level — added at the TOP LEVEL (`lines` untouched), unlike France's own line subfield.
    expect(applied.find((f) => f.key === 'lines')?.fields?.some((f) => f.key === 'buyerReference')).toBe(
      false,
    );
  });

  it('Germany gives every document with lines the same line fields, and touches nothing else', () => {
    const de = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'DE')!;
    expect(de.overlays.map((o) => o.typeId)).toEqual(LINE_DOCUMENT_TYPES);
    expectSameLineOverlays(de);
  });

  it("adds an OPTIONAL top-level 'text' correctionReason field to invoice, conditionally required on correctsInvoiceId (never unconditionally required)", () => {
    const pl = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'PL')!;
    const operations = pl.overlays.find((o) => o.typeId === 'invoice')!.operations;

    const applied = applyFieldOverlay(TRUNK_INVOICE_FIELDS, operations);
    const correctionReason = applied.find((f) => f.key === 'correctionReason')!;

    expect(correctionReason).toBeDefined();
    expect(correctionReason.kind).toBe('text');
    // NEVER unconditionally required — an ordinary, non-correcting Polish invoice must stay unaffected.
    expect(correctionReason.required).toBeFalsy();
    expect(correctionReason.requiredIfPresent).toBe('correctsInvoiceId');
    expect(applied.find((f) => f.key === 'lines')?.fields?.some((f) => f.key === 'correctionReason')).toBe(
      false,
    );
  });

  it('Poland gives every document with lines the same line fields, and touches nothing else', () => {
    const pl = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'PL')!;
    expect(pl.overlays.map((o) => o.typeId)).toEqual(LINE_DOCUMENT_TYPES);
    expectSameLineOverlays(pl);
  });

  it('the merged field, once applied, is genuinely conditional end to end — validateAgainstDescriptor (the real gate) only refuses a missing correctionReason once correctsInvoiceId is set', () => {
    const pl = ALL_COUNTRY_FIELD_OVERLAY_FILES.find((f) => f.countryCode === 'PL')!;
    const operations = pl.overlays.find((o) => o.typeId === 'invoice')!.operations;
    const applied = applyFieldOverlay(TRUNK_INVOICE_FIELDS, operations);
    const registry = new FieldKindRegistry();
    registerCoreFieldKinds(registry);

    // An ORDINARY invoice (no correctsInvoiceId at all): no error for the missing reason.
    const ordinaryErrors = validateAgainstDescriptor(applied, { client: 'client-1', lines: [] }, registry);
    expect(ordinaryErrors.some((e) => e.key === 'correctionReason')).toBe(false);

    // A CORRECTING invoice with no reason: refused, by name.
    const correctingErrors = validateAgainstDescriptor(
      applied,
      { client: 'client-1', correctsInvoiceId: 'invoice-1', lines: [] },
      registry,
    );
    expect(correctingErrors.some((e) => e.key === 'correctionReason')).toBe(true);

    // A CORRECTING invoice WITH a reason: passes.
    const filledErrors = validateAgainstDescriptor(
      applied,
      {
        client: 'client-1',
        correctsInvoiceId: 'invoice-1',
        correctionReason: 'Erreur de quantité',
        lines: [],
      },
      registry,
    );
    expect(filledErrors.some((e) => e.key === 'correctionReason')).toBe(false);
  });
});

// The "drop-in invariant" that used to live here (re-reading this directory's own `*.json` listing
// against `ALL_COUNTRY_FIELD_OVERLAY_FILES`) tested a mechanism that moved: `data/all.ts` no longer
// reads this directory at all (issue #603 step 6) - it derives from `defaultComposedCountryCatalog`,
// which itself is discovered from `countries/data/*.json`. The equivalent proof now lives in
// `countries/data/all.spec.ts`.
