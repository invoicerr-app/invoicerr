/**
 * THE MASTER PROOF for the normalized EN 16931 formats — offline, no network, no mocked
 * validation: a hand-computed fixture goes through the REAL build pipeline (descriptor →
 * `semantic/build-semantic-invoice.ts` → `@e-invoice-eu/core`'s own XML generator) and the REAL
 * vendored EN 16931 Schematron (`vendored/validate-schematron.ts`, node-schematron over the verbatim
 * `.sch` files copied from git tag `avant-refonte-documents`) is the judge, not this file's own
 * opinion of itself. See this file's own describe blocks for what each one proves.
 */
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { computeDocumentTotals } from '../totals/compute-totals';
import { ciiFormatProvider } from './cii-provider';
import { DocumentFormatParty } from './format-provider';
import { ublFormatProvider } from './ubl-provider';

const descriptor: DocumentTypeDescriptor = buildInvoiceDescriptor();

/** French seller, VAT-registered, SIRET on file — the seller identity every BR-S-02/BR-CO-26 check
 *  in the vendored Schematron actually looks for (see `semantic/build-semantic-invoice.ts`'s own
 *  header on why a seller with NO VAT identifier is correctly refused, not papered over). */
const SELLER: DocumentFormatParty = {
  name: 'Dupont Consulting SARL',
  address: '12 Rue de la Paix',
  city: 'Paris',
  postalCode: '75002',
  country: 'France',
  email: 'contact@dupont-consulting.example',
  phone: '+33102030405',
  partyIdentifiers: [
    { scheme: 'VAT', value: 'FR12345678901' },
    { scheme: 'LEGAL_ID', value: '12345678900017' }, // 14-digit SIRET → SIREN 123456789
  ],
};

/** German buyer, VAT-registered — cross-border B2B, same shape the removed engine's own
 *  FR_B2B_STANDARD fixture used (git tag `avant-refonte-documents`,
 *  `compliance/providers/format/__fixtures__/invoices.ts`), adapted to today's descriptor. */
const BUYER: DocumentFormatParty = {
  name: 'Acme GmbH',
  address: 'Friedrichstraße 42',
  city: 'Berlin',
  postalCode: '10117',
  country: 'Germany',
  partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
};

/**
 * Hand-computed: two lines, both at 20% VAT.
 *   line 1: 10 × 1200.00 = 12000.00
 *   line 2:  2 ×  800.00 =  1600.00
 *   net    = 13600.00 ; VAT (20%) = 2720.00 ; gross = 16320.00
 */
const DOCUMENT_DATA = {
  client: 'client-1',
  issueDate: '2026-08-30',
  dueDate: '2026-09-30',
  currency: 'EUR',
  notes: 'Merci de votre confiance.',
  lines: [
    { description: 'Conseil stratégique', quantity: 10, unit: 'hour', unitPrice: 1200, vatRate: '20' },
    { description: 'Formation équipe', quantity: 2, unit: 'day', unitPrice: 800, vatRate: '20' },
  ],
};

const DOCUMENT = { id: 'doc-1', data: DOCUMENT_DATA, displayNumber: 'INV-2026-0001', status: 'sent' };

/** A US seller — carries a (fictional) tax identifier only so BR-S-02/BR-CO-26 (a "Standard rated"
 *  line needs SOME seller tax identifier — this fixture's own DOCUMENT_DATA is 20% VAT) do not fire
 *  for a reason unrelated to what this describe block actually tests. Used only by the BT-23 describe
 *  block below: this bridge's own French-specific checks (SIREN derivation, mentions, BT-23) must
 *  never fire for it. */
const US_SELLER: DocumentFormatParty = {
  name: 'Acme US Inc.',
  address: '1 Main St',
  city: 'Wilmington',
  postalCode: '19801',
  country: 'United States',
  email: 'contact@acme-us.example',
  partyIdentifiers: [{ scheme: 'VAT', value: 'US123456789' }],
};

/** Reads BT-23's own value back out of either syntax's real output — CII's
 *  `BusinessProcessSpecifiedDocumentContextParameter/(ram:)ID` (the exact element
 *  `business-process.ts#applyFrenchBusinessProcess` targets) or UBL's `cbc:ProfileID` (the exact
 *  field `build-semantic-invoice.ts` sets directly) — whichever the syntax actually carries. */
function businessProcessValueFrom(xml: string): string | undefined {
  const cii =
    /<(?:ram:)?BusinessProcessSpecifiedDocumentContextParameter>\s*<(?:ram:)?ID>([^<]*)<\/(?:ram:)?ID>/.exec(
      xml,
    );
  if (cii) return cii[1];
  const ubl = /<cbc:ProfileID>([^<]*)<\/cbc:ProfileID>/.exec(xml);
  return ubl ? ubl[1] : undefined;
}

/** `@e-invoice-eu/core`'s OWN default BT-23/ProfileID value when nothing sets one — the Peppol BIS
 *  billing profile URN (checked directly against the vendored dependency, `FormatUBLService`/
 *  `FormatCIIService#profileID` in `node_modules/@e-invoice-eu/core/dist/e-invoice-eu.cjs.js`), NOT
 *  the literal string "M1" in the currently-vendored version — see `business-process.ts`'s own
 *  header for the full reasoning on why either shape is correctly reported as "absente ou n'est pas
 *  autorisée" by a French PDP's conformity check regardless. Asserted here so a future dependency
 *  bump that silently changes this default is visible as a test failure, not a surprise.
 */
const LIBRARY_DEFAULT_PROFILE_ID = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';

describe('providers.spec — the master proof (fixture computed by hand)', () => {
  it('compute-totals agrees with the hand computation this fixture claims', () => {
    const totals = computeDocumentTotals(descriptor, DOCUMENT_DATA);
    expect(totals.netMinor).toBe(1_360_000); // 13600.00 EUR in cents
    expect(totals.vatMinor).toBe(272_000); // 2720.00 EUR
    expect(totals.grossMinor).toBe(1_632_000); // 16320.00 EUR
    expect(totals.vatBreakdown).toEqual([{ ratePercent: 20, baseMinor: 1_360_000, vatMinor: 272_000 }]);
  });

  describe.each([
    ['CII', ciiFormatProvider, 'CrossIndustryInvoice'] as const,
    ['UBL', ublFormatProvider, 'Invoice'] as const,
  ])('%s — build + REAL XSD-equivalent structural gate + REAL Schematron', (_label, provider, rootTag) => {
    it('builds an artifact the vendored EN 16931 ruleset accepts', async () => {
      const result = await provider.build(descriptor, DOCUMENT, SELLER, BUYER);

      // A failing assertion here prints EVERY BR-* rule the vendored Schematron actually fired —
      // never swallowed: this is a gate, not a report.
      expect(result.validation.errors).toEqual([]);
      expect(result.validation.valid).toBe(true);

      // Root element name only — the namespace PREFIX a builder picks (CII comes out `rsm:`-prefixed,
      // never a bare default namespace) is not this assertion's concern; `structural-check.ts`'s own
      // gate already checked the real (prefix-stripped) local name.
      const xml = Buffer.from(result.bytes).toString('utf-8');
      expect(xml).toMatch(new RegExp(`<(\\w+:)?${rootTag}[ >]`));
    }, 30_000);

    it('(point 2 of the task) amounts in the XML are the ones compute-totals produced, never a re-sum', async () => {
      const totals = computeDocumentTotals(descriptor, DOCUMENT_DATA);
      const result = await provider.build(descriptor, DOCUMENT, SELLER, BUYER);
      const xml = Buffer.from(result.bytes).toString('utf-8');

      const grossMajor = (totals.grossMinor / 100).toFixed(2); // '16320.00' — BT-112/BT-115
      const netMajor = (totals.netMinor / 100).toFixed(2); // '13600.00' — BT-106/BT-109
      const vatMajor = (totals.vatMinor / 100).toFixed(2); // '2720.00'

      expect(xml).toContain(grossMajor);
      expect(xml).toContain(netMajor);
      expect(xml).toContain(vatMajor);
      // The invoice's own displayNumber (BT-1) — never a re-derived or fallback value.
      expect(xml).toContain(DOCUMENT.displayNumber);
    }, 30_000);

    it("a REAL saved document's own issueDate shape (full ISO datetime, not a bare date) still builds — a bug found against a real save, not a hand-built fixture", async () => {
      // `field-kinds.ts`'s 'date' kind stores a full ISO datetime ("2026-05-31T00:00:00.000Z"), not
      // a bare "yyyy-mm-dd" — every fixture in this file had, until this test, only ever exercised
      // the bare-date shape, which is why this 500 reached a REAL "GET .../formats/:syntax" call
      // (curl, against the running test backend, a saved invoice) before it reached a test file. See
      // `shared-build.ts`'s own `toDateOnly` for the fix.
      const documentWithFullDatetime = {
        ...DOCUMENT,
        data: { ...DOCUMENT_DATA, issueDate: '2026-08-30T00:00:00.000Z' },
      };
      const result = await provider.build(descriptor, documentWithFullDatetime, SELLER, BUYER);
      expect(result.validation.errors).toEqual([]);
      expect(result.validation.valid).toBe(true);
    }, 30_000);

    /**
     * BT-23 — now wired via `../content-requirements/` (see
     * `semantic/business-process.ts`'s own header). Every case here is issued ON the shipped content
     * requirement's own `mandatedFrom` (2026-09-01), and every artifact is still judged by the REAL
     * vendored Schematron via `result.validation` — a code that broke the base standard would fail
     * here exactly like any other regression this file's own master proof already catches.
     */
    describe('BT-23 — country-conditional, from what the invoice actually contains', () => {
      const ON_OR_AFTER_MANDATE = '2026-09-01';

      function documentWithSupplyTypes(types: (('GOODS' | 'SERVICES') | undefined)[]) {
        return {
          ...DOCUMENT,
          data: {
            ...DOCUMENT_DATA,
            issueDate: ON_OR_AFTER_MANDATE,
            lines: DOCUMENT_DATA.lines.map((line, i) => ({ ...line, supplyType: types[i] })),
          },
        };
      }

      it('goods-only lines → B1', async () => {
        const result = await provider.build(
          descriptor,
          documentWithSupplyTypes(['GOODS', 'GOODS']),
          SELLER,
          BUYER,
        );
        expect(result.validation.errors).toEqual([]);
        expect(result.validation.valid).toBe(true);
        expect(businessProcessValueFrom(Buffer.from(result.bytes).toString('utf-8'))).toBe('B1');
      }, 30_000);

      it("services-only lines → S1 — the case @e-invoice-eu/core's own default got wrong", async () => {
        const result = await provider.build(
          descriptor,
          documentWithSupplyTypes(['SERVICES', 'SERVICES']),
          SELLER,
          BUYER,
        );
        expect(result.validation.errors).toEqual([]);
        expect(result.validation.valid).toBe(true);
        expect(businessProcessValueFrom(Buffer.from(result.bytes).toString('utf-8'))).toBe('S1');
      }, 30_000);

      it('mixed goods + services lines → M1', async () => {
        const result = await provider.build(
          descriptor,
          documentWithSupplyTypes(['GOODS', 'SERVICES']),
          SELLER,
          BUYER,
        );
        expect(result.validation.errors).toEqual([]);
        expect(businessProcessValueFrom(Buffer.from(result.bytes).toString('utf-8'))).toBe('M1');
      }, 30_000);

      it('no supplyType declared on any line → M1 — the value that asserts nothing false about the content', async () => {
        const result = await provider.build(
          descriptor,
          documentWithSupplyTypes([undefined, undefined]),
          SELLER,
          BUYER,
        );
        expect(result.validation.errors).toEqual([]);
        expect(businessProcessValueFrom(Buffer.from(result.bytes).toString('utf-8'))).toBe('M1');
      }, 30_000);

      // MUTATION TARGET (task's own mutation #2): applying BT-23 regardless of seller country would
      // make this assertion fail — the seller here is American, not French.
      it("a US seller: no BT-23 imposed — the library's own default is left exactly as it is", async () => {
        const result = await provider.build(
          descriptor,
          documentWithSupplyTypes(['GOODS', 'GOODS']),
          US_SELLER,
          BUYER,
        );
        expect(result.validation.errors).toEqual([]);
        expect(result.validation.valid).toBe(true);
        const value = businessProcessValueFrom(Buffer.from(result.bytes).toString('utf-8'));
        expect(value).toBe(LIBRARY_DEFAULT_PROFILE_ID);
        expect(['B1', 'S1', 'M1']).not.toContain(value);
      }, 30_000);
    });
  });
});

/**
 * USER DECISION —
 * `countries/data/fr.json (section "identifiers")`'s LEGAL_ID field now accepts EITHER a 9-digit SIREN or a
 * 14-digit SIRET (see that file's own `notes`). This is the proof the DECISION actually holds where
 * it matters — the exported BT-29/BT-30 (`cac:PartyLegalEntity/cbc:CompanyID`, ISO 6523 scheme
 * '0002') — not just that the catalog's own `pattern` string was edited: a 9-digit SIREN typed
 * directly must reach the SAME XML as a 14-digit SIRET, because `build-semantic-invoice.ts#einvoiceLegalId`
 * only ever SLICES a 14-digit value and passes anything else through unchanged (see that function's
 * own header) — so a 9-digit input was already, structurally, never re-derived. Judged by the REAL
 * vendored EN 16931 Schematron, exactly like the master proof above, never a hand-asserted opinion.
 */
describe('SIREN (9 digits) is accepted and emits the identical SIREN as a SIRET (14 digits)', () => {
  const SELLER_WITH_SIREN: DocumentFormatParty = {
    ...SELLER,
    partyIdentifiers: [
      { scheme: 'VAT', value: 'FR12345678901' },
      { scheme: 'LEGAL_ID', value: '123456789' }, // 9-digit SIREN, typed directly — no SIRET on file
    ],
  };

  describe.each([['CII', ciiFormatProvider] as const, ['UBL', ublFormatProvider] as const])(
    '%s',
    (_label, provider) => {
      it('a bare 9-digit SIREN builds a VALID artifact carrying scheme 0002 = 123456789', async () => {
        const result = await provider.build(descriptor, DOCUMENT, SELLER_WITH_SIREN, BUYER);
        expect(result.validation.errors).toEqual([]);
        expect(result.validation.valid).toBe(true);

        const xml = Buffer.from(result.bytes).toString('utf-8');
        // CII: <ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">123456789</ram:ID></...>
        // UBL: <cac:PartyLegalEntity><cbc:CompanyID schemeID="0002">123456789</cbc:CompanyID></...>
        expect(xml).toMatch(/(?:ram:ID|cbc:CompanyID) schemeID="0002">123456789<\/(?:ram:ID|cbc:CompanyID)>/);
      }, 30_000);

      it('a 9-digit SIREN and a 14-digit SIRET emit the EXACT SAME seller identity XML (the SIREN portion is byte-identical)', async () => {
        const withSiren = await provider.build(descriptor, DOCUMENT, SELLER_WITH_SIREN, BUYER);
        const withSiret = await provider.build(descriptor, DOCUMENT, SELLER, BUYER); // SELLER: 14-digit SIRET
        expect(withSiren.validation.valid).toBe(true);
        expect(withSiret.validation.valid).toBe(true);

        const xmlSiren = Buffer.from(withSiren.bytes).toString('utf-8');
        const xmlSiret = Buffer.from(withSiret.bytes).toString('utf-8');
        // Byte-identical: neither fixture's own raw digits (9 vs 14) leak through anywhere — both reduce
        // to the SAME 9-digit SIREN before this bridge ever builds the semantic model.
        expect(xmlSiren).toBe(xmlSiret);
        expect(xmlSiren).not.toContain('12345678900017'); // the 14-digit SIRET never appears
        expect(xmlSiren).toContain('123456789'); // only the derived SIREN does
      }, 30_000);
    },
  );
});

/**
 * BT-80 (Deliver to country) — `build-semantic-invoice.ts`'s own header (on `cac:Delivery`) records
 * the real 400 (BR-IC-12) that motivated this: EN 16931 requires BT-80 the moment ANY line resolves
 * to VAT category 'K' (Intra-Community supply). The fixture below injects `__crossBorderCategory`/
 * `__crossBorderExemptionReason` directly onto a line — the EXACT sidecar convention
 * `tax/resolve-invoice-tax.ts` writes onto a real cross-border invoice's `data` before this bridge
 * ever sees it (see `shared-build.ts`'s own header) — rather than re-deriving a category from a bare
 * rate, which this bridge structurally cannot do (see this file's own header, "VAT category"). Judged
 * by the REAL vendored Schematron, exactly like the master proof above, never a hand-asserted opinion.
 */
describe('BT-80 (Deliver to country) — required, and only required, for an Intra-Community supply line', () => {
  // Line 1 becomes an Intra-Community supply (0%, category K, VATEX-EU-IC reason — the exact code
  // `tax-engine.ts` emits); line 2 stays the ordinary 20% standard-rated line the master proof already
  // exercises, so this fixture is also a mixed-rate, mixed-category invoice (BR-IC-01/-08 both need
  // exactly one 'K' entry in the VAT breakdown, not every line turned into one).
  const INTRA_COMMUNITY_DOCUMENT = {
    ...DOCUMENT,
    data: {
      ...DOCUMENT_DATA,
      lines: [
        {
          ...DOCUMENT_DATA.lines[0],
          vatRate: '0',
          __crossBorderCategory: 'K',
          __crossBorderExemptionReason: 'VATEX-EU-IC',
        },
        DOCUMENT_DATA.lines[1],
      ],
    },
  };

  describe.each([
    [
      'CII',
      ciiFormatProvider,
      /<ram:ShipToTradeParty>[\s\S]*?<ram:CountryID>([A-Z]+)<\/ram:CountryID>/,
    ] as const,
    [
      'UBL',
      ublFormatProvider,
      /<cac:DeliveryLocation>[\s\S]*?<cbc:IdentificationCode>([A-Z]+)<\/cbc:IdentificationCode>/,
    ] as const,
  ])('%s', (_label, provider, deliveryCountryPattern) => {
    it("an Intra-Community supply line (category K): BT-80 IS emitted, carries the buyer's own country, and the REAL Schematron accepts the document (BR-IC-12)", async () => {
      const result = await provider.build(descriptor, INTRA_COMMUNITY_DOCUMENT, SELLER, BUYER);
      const xml = Buffer.from(result.bytes).toString('utf-8');

      // BUYER's own country (Germany) — this descriptor has no distinct ship-to address, so the
      // buyer's billing country is the only delivery destination it can express (see this file's own
      // header on `cac:Delivery`).
      expect(deliveryCountryPattern.exec(xml)?.[1]).toBe('DE');

      // A failing assertion here prints EVERY BR-* rule the vendored Schematron actually fired —
      // never swallowed: this is a gate, not a report.
      expect(result.validation.errors).toEqual([]);
      expect(result.validation.valid).toBe(true);
    }, 30_000);

    it('an ordinary (non-K) invoice: BT-80 is NOT emitted — the exact pre-existing XML shape this fix must leave untouched', async () => {
      const result = await provider.build(descriptor, DOCUMENT, SELLER, BUYER);
      const xml = Buffer.from(result.bytes).toString('utf-8');
      expect(xml).not.toMatch(/ShipToTradeParty|DeliveryLocation/);
      expect(result.validation.errors).toEqual([]);
      expect(result.validation.valid).toBe(true);
    }, 30_000);
  });
});

/**
 * Issue #145 — an optional per-line `date` ("when the work was done"). The real risk this repo cares
 * about most (see invoice.descriptor.ts's own "The line shape" bullet on `date`, and
 * `shared-build.spec.ts`/`national/national-lines.spec.ts` for the same proof at the extraction
 * choke-point, unit-level): a new line field must never silently reach a document this repository
 * sends to a tax authority. Proven here against REAL generated XML, not merely the intermediate
 * `SemanticLineInput` object — the strongest form this file's own "master proof" already holds
 * everything else to.
 */
describe('issue #145 — a line `date` never leaks into a generated EN 16931 payload', () => {
  // A value with no plausible collision against anything else this fixture's DOCUMENT_DATA already
  // contains (no issueDate/dueDate, no amount, no description word) — so `.not.toContain` here is a
  // real assertion about `date` specifically, not a coincidence of some OTHER field's own text.
  const LINE_WORK_DATE = '2019-11-05';
  const DOCUMENT_WITH_LINE_DATE = {
    ...DOCUMENT,
    data: {
      ...DOCUMENT_DATA,
      lines: [{ ...DOCUMENT_DATA.lines[0], date: LINE_WORK_DATE }, DOCUMENT_DATA.lines[1]],
    },
  };

  describe.each([['CII', ciiFormatProvider] as const, ['UBL', ublFormatProvider] as const])(
    '%s',
    (_label, provider) => {
      it('the generated XML does not contain the line date anywhere, and still validates exactly as without it', async () => {
        const result = await provider.build(descriptor, DOCUMENT_WITH_LINE_DATE, SELLER, BUYER);
        const xml = Buffer.from(result.bytes).toString('utf-8');

        expect(xml).not.toContain(LINE_WORK_DATE);
        // Not merely absent by accident — the document must still be exactly as valid as the master
        // proof's own fixture (same lines, same totals, one extra unmapped key).
        expect(result.validation.errors).toEqual([]);
        expect(result.validation.valid).toBe(true);
      }, 30_000);
    },
  );
});

describe('line unit: a picked code is exported as is, free text as C62', () => {
  const DOCUMENT_WITH_UNITS = {
    ...DOCUMENT,
    data: {
      ...DOCUMENT_DATA,
      lines: [
        { ...DOCUMENT_DATA.lines[0], unit: 'H87' },
        { ...DOCUMENT_DATA.lines[1], unit: 'sprint' },
      ],
    },
  };

  it.each([
    ['CII', ciiFormatProvider, 'BilledQuantity'] as const,
    ['UBL', ublFormatProvider, 'InvoicedQuantity'] as const,
  ])(
    '%s',
    async (_label, provider, element) => {
      const result = await provider.build(descriptor, DOCUMENT_WITH_UNITS, SELLER, BUYER);
      const xml = Buffer.from(result.bytes).toString('utf-8');
      const units = [...xml.matchAll(new RegExp(`<[\\w:]*${element} unitCode="([^"]+)"`, 'g'))].map(
        (m) => m[1],
      );

      expect(units).toEqual(['H87', 'C62']);
      expect(xml).not.toContain('sprint');
      expect(result.validation.errors).toEqual([]);
    },
    30_000,
  );
});

describe('line unit: text stored on an issued invoice exports the code it always had', () => {
  const ISSUED_WITH_TEXT_UNITS = {
    ...DOCUMENT,
    data: {
      ...DOCUMENT_DATA,
      lines: [
        { ...DOCUMENT_DATA.lines[0], unit: 'piece' },
        { ...DOCUMENT_DATA.lines[1], unit: 'm' },
        { ...DOCUMENT_DATA.lines[1], unit: 'h' },
      ],
    },
  };

  it.each([
    ['CII', ciiFormatProvider, 'BilledQuantity'] as const,
    ['UBL', ublFormatProvider, 'InvoicedQuantity'] as const,
  ])(
    '%s',
    async (_label, provider, element) => {
      const result = await provider.build(descriptor, ISSUED_WITH_TEXT_UNITS, SELLER, BUYER);
      const xml = Buffer.from(result.bytes).toString('utf-8');
      const units = [...xml.matchAll(new RegExp(`<[\\w:]*${element} unitCode="([^"]+)"`, 'g'))].map(
        (m) => m[1],
      );

      expect(units).toEqual(['C62', 'MTR', 'C62']);
    },
    30_000,
  );
});

describe('BT-33: the seller company-law mentions reach both EN 16931 syntaxes', () => {
  const seller: DocumentFormatParty = {
    ...SELLER,
    language: 'en',
    companyLaw: {
      legalForm: 'FR_SAS',
      values: {
        shareCapital: { amount: '10000', currency: 'EUR' },
        registerCity: 'Paris',
      },
    },
  };

  describe.each([
    ['CII', ciiFormatProvider, '<ram:Description>', '</ram:Description>'] as const,
    ['UBL', ublFormatProvider, '<cbc:CompanyLegalForm>', '</cbc:CompanyLegalForm>'] as const,
  ])('%s', (_label, provider, open, close) => {
    it('carries the resolved lines once, in the field the syntax gives BT-33', async () => {
      const result = await provider.build(descriptor, DOCUMENT, seller, BUYER);

      expect(result.validation.valid).toBe(true);
      const xml = new TextDecoder().decode(result.bytes);
      expect(xml).toContain(`${open}SAS with a share capital of 10000.00 EUR; RCS Paris${close}`);
      expect(xml.split(open)).toHaveLength(2);
    }, 180_000);
  });
});

function invoiceWithLineDates(...dates: (string | undefined)[]) {
  return {
    id: 'doc-1',
    displayNumber: 'INV-2026-0001',
    status: 'sent',
    data: {
      client: 'client-1',
      issueDate: '2026-12-22',
      dueDate: '2027-01-22',
      currency: 'EUR',
      lines: dates.map((date) => ({
        description: 'Work',
        quantity: 1,
        unit: 'hour',
        unitPrice: 100,
        vatRate: '20',
        date,
      })),
    },
  };
}

async function build(provider: typeof ciiFormatProvider, ...dates: (string | undefined)[]) {
  const result = await provider.build(descriptor, invoiceWithLineDates(...dates), SELLER, BUYER);
  expect(result.validation.errors).toEqual([]);
  return Buffer.from(result.bytes).toString('utf-8').replace(/>\s+</g, '><');
}

const ciiDate = (tag: string, date: string) =>
  new RegExp(`${tag}><udt:DateTimeString format="102">${date}<`);

describe('delivery date of an e-invoice follows the line dates', () => {
  describe('CII', () => {
    it('keeps the issue date when no line is dated', async () => {
      const xml = await build(ciiFormatProvider, undefined);
      expect(xml).toMatch(ciiDate('OccurrenceDateTime', '20261222'));
      expect(xml).not.toContain('BillingSpecifiedPeriod');
    }, 30_000);

    it('states the date all lines share', async () => {
      const xml = await build(ciiFormatProvider, '2026-11-30', '2026-11-30');
      expect(xml).toMatch(ciiDate('OccurrenceDateTime', '20261130'));
      expect(xml).not.toContain('BillingSpecifiedPeriod');
    }, 30_000);

    it('states a billing period and per-line periods when dates differ, undated lines counting as the issue date', async () => {
      const xml = await build(ciiFormatProvider, '2026-11-15', undefined);
      expect(xml).not.toContain('ActualDeliverySupplyChainEvent');
      expect(xml).toContain('ApplicableHeaderTradeDelivery');
      expect(xml.match(/<ram:BillingSpecifiedPeriod>/g)).toHaveLength(3);
      expect(xml).toMatch(ciiDate('StartDateTime', '20261115'));
      expect(xml).toMatch(ciiDate('EndDateTime', '20261222'));
    }, 30_000);
  });

  describe('UBL', () => {
    it('states the date all lines share', async () => {
      const xml = await build(ublFormatProvider, '2026-11-30');
      expect(xml).toContain('<cbc:ActualDeliveryDate>2026-11-30</cbc:ActualDeliveryDate>');
      expect(xml).not.toContain('InvoicePeriod');
    }, 30_000);

    it('states a billing period and per-line periods when dates differ', async () => {
      const xml = await build(ublFormatProvider, '2026-11-15', '2026-11-30');
      expect(xml).not.toContain('ActualDeliveryDate');
      expect(xml.match(/<cac:InvoicePeriod>/g)).toHaveLength(3);
      expect(xml).toContain('<cbc:StartDate>2026-11-15</cbc:StartDate><cbc:EndDate>2026-11-30</cbc:EndDate>');
    }, 30_000);
  });
});
