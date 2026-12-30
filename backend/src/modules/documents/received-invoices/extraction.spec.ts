/**
 * Received-invoice extraction's OWN master proof: every extraction path runs against XML/PDF our OWN outbound
 * providers (`cii-provider.ts`/`ubl-provider.ts`/`facturx-provider.ts`) actually produce — never a
 * hand-written XML fixture, and never `@e-invoice-eu/core`'s `fromXml` (the documented CII round-trip
 * bug this module's own header explains avoiding). The exact fixture (seller/buyer/lines) and its
 * hand-computed totals are copied verbatim from `formats/providers.spec.ts` ("Hand-computed") so the
 * expected numbers here are independently traceable to the same arithmetic that
 * file already proves against the REAL vendored EN 16931 Schematron.
 */
import { vi, type Mock } from 'vitest';

import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { ciiFormatProvider } from '../formats/cii-provider';
import { buildFacturxFormatProvider } from '../formats/facturx-provider';
import { DocumentFormatParty } from '../formats/format-provider';
import * as renderInstancePdf from '../rendering/render-instance-pdf';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { ublFormatProvider } from '../formats/ubl-provider';
import { extractReceivedInvoiceFields } from './extraction';

vi.mock('../rendering/render-instance-pdf');

const descriptor: DocumentTypeDescriptor = buildInvoiceDescriptor();

/** Same seller/buyer `formats/providers.spec.ts` uses — a seller the vendored Schematron actually
 *  accepts (VAT + SIRET on file), so the generated artifacts are genuinely valid EN 16931 output, not
 *  merely well-formed XML. */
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
    { scheme: 'LEGAL_ID', value: '12345678900017' },
  ],
};

const BUYER: DocumentFormatParty = {
  name: 'Acme GmbH',
  address: 'Friedrichstraße 42',
  city: 'Berlin',
  postalCode: '10117',
  country: 'Germany',
  partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
};

/**
 * Hand-computed (copied from `formats/providers.spec.ts`):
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

const DOCUMENT = {
  id: 'doc-1',
  data: DOCUMENT_DATA,
  displayNumber: 'INV-2026-0001',
  status: 'sent',
  createdAt: new Date('2026-08-30'),
};

/** BG-25, both syntaxes — read off `DOCUMENT_DATA.lines` above via BT-153/BT-129/BT-146/BT-152 (never
 *  BT-131 — see extraction.ts's own header on why `unitPrice`, not the line's own net total, is what
 *  round-trips exactly through `compute-totals.ts`'s existing quantity×unitPrice engine here: no
 *  discount on either line, so this fixture's own `LineExtensionAmount`/`LineTotalAmount` (12000.00,
 *  1600.00) already equal quantity×unitPrice exactly). `vatRate` is the RAW TEXT the generator wrote
 *  ("20"), matching the 'select' field kind's own string convention. */
const EXPECTED_LINES = [
  { description: 'Conseil stratégique', quantity: 10, unit: 'HUR', unitPrice: 1200, vatRate: '20' },
  { description: 'Formation équipe', quantity: 2, unit: 'DAY', unitPrice: 800, vatRate: '20' },
];

describe('received-invoices/extraction — proven against OUR OWN outbound artifacts', () => {
  // The three tests below build a real CII/UBL artifact through the REAL vendored EN 16931
  // Schematron (this file's own header) before ever getting to extraction — the same per-call cost
  // `formats/providers.spec.ts`'s sibling tests already budget 30_000ms for (the heavier Factur-X
  // round-trip further down already carries its own, larger 60_000 budget with its own measurement
  // comment). Measured directly: on an otherwise-idle box the CII-backed ones run 3.5s-3.8s; pinned
  // to 2 cores with `--maxWorkers=2` (this repo's own CI figure) that measurably clears 5000ms — the
  // 2026-09 CI timeout this budget exists to fix. 30_000 restores the headroom the rest of this test
  // family already has; this file simply never got it for these three when it was written.
  it('CII: every field extracted matches the hand-computed fixture exactly', async () => {
    const built = await ciiFormatProvider.build(descriptor, DOCUMENT, SELLER, BUYER);
    expect(built.validation.valid).toBe(true); // sanity: this IS a real, EN 16931-valid CII document
    const xml = Buffer.from(built.bytes).toString('utf-8');

    const result = await extractReceivedInvoiceFields(
      new TextEncoder().encode(xml),
      'application/xml',
      'invoice.xml',
    );

    expect(result.syntax).toBe('CII');
    expect(result.fields).toEqual({
      supplierNumber: 'INV-2026-0001',
      issueDate: '2026-08-30',
      supplier: 'Dupont Consulting SARL',
      // SELLER's own `partyIdentifiers` VAT entry, round-tripped through
      // `SellerTradeParty/SpecifiedTaxRegistration/ID` (see extraction.ts's own header).
      supplierVatId: 'FR12345678901',
      currency: 'EUR',
      netAmount: 13600,
      vatAmount: 2720,
      grossAmount: 16320,
      documentKind: 'invoice',
      documentTypeCode: '380',
      lines: EXPECTED_LINES,
    });
  }, 30_000);

  it('UBL: every field extracted matches the hand-computed fixture exactly', async () => {
    const built = await ublFormatProvider.build(descriptor, DOCUMENT, SELLER, BUYER);
    expect(built.validation.valid).toBe(true);
    const xml = Buffer.from(built.bytes).toString('utf-8');

    const result = await extractReceivedInvoiceFields(
      new TextEncoder().encode(xml),
      'application/xml',
      'invoice.xml',
    );

    expect(result.syntax).toBe('UBL');
    expect(result.fields).toEqual({
      supplierNumber: 'INV-2026-0001',
      issueDate: '2026-08-30',
      supplier: 'Dupont Consulting SARL',
      // Same SELLER identifier, this time round-tripped through
      // `AccountingSupplierParty/.../PartyTaxScheme/CompanyID` (see extraction.ts's own header on why
      // this is scoped to THAT block, never `PartyLegalEntity`'s own, sibling `CompanyID`).
      supplierVatId: 'FR12345678901',
      currency: 'EUR',
      netAmount: 13600,
      vatAmount: 2720,
      grossAmount: 16320,
      documentKind: 'invoice',
      documentTypeCode: '380',
      lines: EXPECTED_LINES,
    });
  }, 30_000);

  it('mime/dialect detection also works from a .xml filename alone (no explicit XML mime)', async () => {
    const built = await ciiFormatProvider.build(descriptor, DOCUMENT, SELLER, BUYER);
    const xml = Buffer.from(built.bytes).toString('utf-8');

    const result = await extractReceivedInvoiceFields(
      new TextEncoder().encode(xml),
      'application/octet-stream',
      'supplier-invoice.xml',
    );

    expect(result.syntax).toBe('CII');
    expect(result.fields.supplierNumber).toBe('INV-2026-0001');
  }, 30_000);

  describe('Factur-X — the embedded CII is found and extracted out of a real PDF/A-3', () => {
    async function fakeRealPdf(): Promise<Buffer> {
      const { PDFDocument } = require('pdf-lib');
      const doc = await PDFDocument.create();
      doc.addPage([200, 200]);
      return Buffer.from(await doc.save());
    }

    beforeEach(async () => {
      // Same mock shape `formats/facturx-provider.spec.ts` uses, for the identical reason: a REAL,
      // valid PDF built with `pdf-lib` (so `@e-invoice-eu/core`'s embedder genuinely has bytes to
      // attach to), while `rendering/render-instance-pdf.ts` (real Puppeteer) has no business here.
      (renderInstancePdf.renderDocumentInstance as Mock).mockResolvedValue({
        pdf: await fakeRealPdf(),
        totals: {
          currency: 'EUR',
          lines: [],
          netMinor: 0,
          vatMinor: 0,
          grossMinor: 0,
          vatBreakdown: [],
          warnings: [],
        },
        referenceLabels: {},
        companyName: SELLER.name,
      });
    });

    // Budget, not an assertion. This is the heaviest single test in the suite: it builds a real
    // PDF/A-3, embeds the CII, runs the full vendored EN 16931 Schematron over it, and only then
    // parses the result back out -- the same build-and-validate work every sibling format spec
    // budgets 30_000ms for, plus the extraction on top.
    //
    // It cleared 20_000 and then 30_000 on CI anyway, and the reason was not this test: the whole
    // backend suite runs 4.5x slower there (458s against 102s locally) because jest's own
    // `maxWorkers: 4` -- a figure that suits a developer machine -- has four workers contending for
    // a runner's far smaller core count. The CI job now caps workers at 2, which alone brings this
    // under 30s in a two-core simulation here. 60_000 is the margin on top, so a slower runner on a
    // bad day does not turn a passing test red again.
    it('extracts the embedded CII, with every field matching the same fixture', async () => {
      const provider = buildFacturxFormatProvider({ referenceRegistry: new EntityReferenceRegistry() });
      const built = await provider.build(descriptor, DOCUMENT, SELLER, BUYER, 'company-1');
      expect(built.validation.valid).toBe(true);

      const result = await extractReceivedInvoiceFields(built.bytes, 'application/pdf', 'invoice.pdf');

      expect(result.syntax).toBe('FACTURX_CII');
      expect(result.fields).toEqual({
        supplierNumber: 'INV-2026-0001',
        issueDate: '2026-08-30',
        supplier: 'Dupont Consulting SARL',
        supplierVatId: 'FR12345678901', // Factur-X is the SAME CII — see the CII test above.
        currency: 'EUR',
        netAmount: 13600,
        vatAmount: 2720,
        grossAmount: 16320,
        documentKind: 'invoice',
        documentTypeCode: '380',
        lines: EXPECTED_LINES,
      });
    }, 60_000);
  });

  describe('a plain PDF with no embedded XML — never a refusal, just nothing to pre-fill', () => {
    it('yields an empty extraction (syntax null, every field undefined) for a real, attachment-less PDF', async () => {
      const { PDFDocument } = require('pdf-lib');
      const plain = await PDFDocument.create();
      plain.addPage([200, 200]);
      const bytes = await plain.save();

      const result = await extractReceivedInvoiceFields(bytes, 'application/pdf', 'scanned-invoice.pdf');

      expect(result).toEqual({ syntax: null, fields: {} });
    });

    it('yields an empty extraction (never throws) for bytes that are not even a parseable PDF at all', async () => {
      const bytes = new TextEncoder().encode('this is not a PDF');
      const result = await extractReceivedInvoiceFields(bytes, 'application/pdf', 'not-really-a-pdf.pdf');
      expect(result).toEqual({ syntax: null, fields: {} });
    });
  });

  it('an unrecognized XML dialect degrades to an empty extraction rather than throwing', async () => {
    const xml = '<?xml version="1.0"?><SomethingElseEntirely><Foo>bar</Foo></SomethingElseEntirely>';
    const result = await extractReceivedInvoiceFields(
      new TextEncoder().encode(xml),
      'application/xml',
      'x.xml',
    );
    expect(result).toEqual({ syntax: null, fields: {} });
  });

  it('an unrecognized mime/extension altogether degrades to an empty extraction', async () => {
    const result = await extractReceivedInvoiceFields(
      new TextEncoder().encode('hello'),
      'application/octet-stream',
      'notes.txt',
    );
    expect(result).toEqual({ syntax: null, fields: {} });
  });

  describe('entity decoding and adversarial input — never a literal entity, never a stall', () => {
    // Hand-written on purpose, unlike the rest of this file's own "never a hand-written fixture"
    // rule (see this file's own header): these three tests prove a MECHANICAL parser property
    // (entity decoding, resilience to a pathological shape, the size bound) rather than a
    // field-mapping fact about what our own providers emit — the same reasoning
    // `received-invoices.service.spec.ts`'s own hand-written `MINIMAL_CII_XML` fixture already relies on.

    // How "no catastrophic backtracking" is asserted, and why it is ONE absolute budget.
    //
    // This used to time the same operation at two input sizes and assert that the ratio stayed
    // under 12. A ratio of two wall-clock measurements is only as stable as the quieter of the two:
    // the small run took a few milliseconds, so one scheduler stall or garbage collection pause on
    // a loaded shared runner moved the ratio past the bound (14.0 against 12, on a branch that never
    // touched this module). Comparing two measured durations is the flaky part, so it is gone.
    //
    // What replaces it is a single timed run against a budget, with an input shaped so the budget
    // sits far from BOTH outcomes instead of between two close ones. The old regex-based reader
    // re-scanned the rest of the document from every opening tag looking for a close tag that never
    // comes: its cost is (opening tags) x (bytes after them). A parser's cost is (opening tags) +
    // (bytes after them). So the deposit below is a few thousand never-closed opening tags followed
    // by a long run of plain text: the product explodes while the sum stays small. Measured on a
    // busy dev box, same input: about 100 ms for the current parser, about 25 s once the old
    // regex is put back in front of it (so 10x headroom under the budget on one side, 25x over it
    // on the other; a CI runner is faster on both sides, which keeps the gap). The deposit stays
    // under the reader's own byte cap, so the parser really walks it instead of refusing it.

    const CII_WITH_ENTITIES = `<?xml version="1.0" encoding="utf-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100">
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty><ram:Name>Boulangerie Caf&#233; &amp; Fils</ram:Name></ram:SellerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

    it('decodes the predefined entity (&amp;) and a numeric character reference (&#233;) — never left literal', async () => {
      const result = await extractReceivedInvoiceFields(
        new TextEncoder().encode(CII_WITH_ENTITIES),
        'application/xml',
        'supplier.xml',
      );

      expect(result.syntax).toBe('CII');
      // Never `Boulangerie Caf&#233; &amp; Fils` — the literal, un-decoded text the old regex-based
      // reader used to hand `supplier-reconciliation.ts`, which could then never match it against a
      // Client's own, properly-decoded `name`.
      expect(result.fields.supplier).toBe('Boulangerie Café & Fils');
    });

    it('a deposit rich in never-closed opening tags is rejected fast — no catastrophic backtracking', async () => {
      const OPEN_TAG_COUNT = 5_000;
      const TRAILING_TEXT_BYTES = 4_000_000;
      const BUDGET_MS = 1_000;
      const buildBomb = (openTagCount: number, trailingTextBytes: number) =>
        '<?xml version="1.0"?><rsm:CrossIndustryInvoice ' +
        'xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" ' +
        'xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100">' +
        '<ram:IncludedSupplyChainTradeLineItem>'.repeat(openTagCount) + // deliberately never closed
        'x'.repeat(trailingTextBytes);

      // Untimed warm-up on a tiny deposit, so module loading and JIT compilation of the reader are
      // not billed to the timed run below.
      const warmUp = await extractReceivedInvoiceFields(
        new TextEncoder().encode(buildBomb(10, 10)),
        'application/xml',
        'bomb.xml',
      );

      const bomb = new TextEncoder().encode(buildBomb(OPEN_TAG_COUNT, TRAILING_TEXT_BYTES));
      const start = performance.now();
      const result = await extractReceivedInvoiceFields(bomb, 'application/xml', 'bomb.xml');
      const elapsedMs = performance.now() - start;

      expect(elapsedMs).toBeLessThan(BUDGET_MS);
      // Malformed (never actually closed) — an honest empty extraction, never a thrown error.
      expect(warmUp).toEqual({ syntax: null, fields: {} });
      expect(result).toEqual({ syntax: null, fields: {} });
      // A regression is synchronous and cannot be interrupted, so give it room to finish and fail
      // on the budget above rather than on the runner's default per-test timeout.
    }, 120_000);

    it('never resolves an external entity (XXE) — the file it points at is never read', async () => {
      const xxe = `<?xml version="1.0"?>
<!DOCTYPE root [<!ENTITY xxe SYSTEM "file:///etc/hostname">]>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">
  <rsm:SupplyChainTradeTransaction>
    <SellerTradeParty><Name>&xxe;</Name></SellerTradeParty>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

      const result = await extractReceivedInvoiceFields(
        new TextEncoder().encode(xxe),
        'application/xml',
        'xxe.xml',
      );

      // `@xmldom/xmldom` never fetches a SYSTEM/PUBLIC entity at all (see this file's own header) —
      // it reports the reference as a plain parse error instead, which `parseXmlDocument` treats as
      // malformed. The point of this test is not the exact outcome shape, it is what must NEVER
      // appear anywhere in it: the target file's own content, or the unresolved entity being silently
      // dropped and leaving a false empty string that could be mistaken for "no supplier name at all".
      expect(JSON.stringify(result)).not.toMatch(/root:|nobody|localhost/); // typical /etc/hostname content
      expect(result).toEqual({ syntax: null, fields: {} });
    });

    it('a billion-laughs entity blowup is refused, never expanded', async () => {
      // "Never expanded" is a property of the OUTPUT, not of the clock. Same underlying reason as
      // the XXE test above: `@xmldom/xmldom` expands no custom entity at all (the five predefined
      // ones plus numeric character references, nothing else, see this file's own header), so an
      // exponentially-nested one never multiplies out in memory; it is reported as an "entity not
      // found" parse error, same as any other malformed document.
      //
      // That is what the three steps below assert, and none of them needs a stopwatch:
      //  1. CONTROL. The same document with the supplier name written out extracts it normally. Any
      //     empty result further down is therefore the entity being refused, never an unreadable
      //     fixture quietly passing a test that no longer checks anything.
      //  2. ONE custom entity, the single level a billion-laughs bomb is built out of. A parser that
      //     resolved custom entities would hand back `supplier: 'Boulangerie Dupont'` here, and it
      //     would do so whatever expansion limit it enforces, because one level is under every
      //     limit there is. This is the assertion that actually guards the property.
      //  3. NINE nested levels, declaring 10^8 occurrences of `lol` (roughly 300MB of text) out of a
      //     document under a kilobyte, behaving exactly like step 2 and leaking nothing.
      //
      // The previous version of this test compared the elapsed time of steps 2 and 3, which is what
      // made it flaky: both runs finish in a fraction of a millisecond, the shared helper above
      // floors the denominator at 1ms, and the ratio becomes the raw duration of the second run. See
      // that helper's own comment for the two CI failures this cost.
      const buildCii = (supplierName: string, internalSubset = '') =>
        `<?xml version="1.0"?>
${internalSubset}<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">
  <rsm:SupplyChainTradeTransaction>
    <SellerTradeParty><Name>${supplierName}</Name></SellerTradeParty>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

      /** Level 1 is the literal `lol`; every level after it references the previous one ten times. */
      const billionLaughsSubset = (levels: number) => {
        const decls = ['<!ENTITY lol "lol">'];
        for (let level = 2; level <= levels; level++) {
          const prevRef = `&${level === 2 ? 'lol' : `lol${level - 1}`};`;
          decls.push(`<!ENTITY lol${level} "${prevRef.repeat(10)}">`);
        }
        return `<!DOCTYPE lolz [\n${decls.join('\n')}\n]>\n`;
      };

      const extract = (xml: string) =>
        extractReceivedInvoiceFields(new TextEncoder().encode(xml), 'application/xml', 'lol.xml');

      // 1. Control.
      expect(await extract(buildCii('Boulangerie Dupont'))).toEqual({
        syntax: 'CII',
        fields: { supplier: 'Boulangerie Dupont' },
      });

      // 2. One custom entity, declared in the document's own internal DTD subset.
      const oneLevel = buildCii(
        '&supplierName;',
        '<!DOCTYPE lolz [\n<!ENTITY supplierName "Boulangerie Dupont">\n]>\n',
      );
      expect(await extract(oneLevel)).toEqual({ syntax: null, fields: {} });

      // 3. Nine levels. Under MAX_XML_INPUT_BYTES (5MB) by four orders of magnitude, so the size
      //    bound cannot be what refuses this one: the refusal comes from the parser itself.
      const LEVELS = 9;
      const bomb = buildCii(`&lol${LEVELS};`, billionLaughsSubset(LEVELS));
      expect(Buffer.byteLength(bomb, 'utf-8')).toBeLessThan(2_000);

      const resultLarge = await extract(bomb);
      expect(resultLarge).toEqual({ syntax: null, fields: {} });
      // Not one level of what the DOCTYPE declared reached the output.
      expect(JSON.stringify(resultLarge)).not.toContain('lol');
    });

    it('a deposit over the size bound is refused on its size alone, however readable it is', async () => {
      // `MAX_XML_INPUT_BYTES` is 5MB (extraction.ts). What proves the bound is enforced is not how
      // fast an oversized deposit comes back: it is that a deposit this module reads PERFECTLY, and
      // demonstrably does read perfectly four lines below, stops being read at all once padding
      // pushes it over. The two documents differ in nothing but the length of an XML comment, so the
      // size is the only variable between a full extraction and an empty one. Raising or dropping
      // the bound turns the second assertion into the supplier name the first one already returned.
      //
      // The pair this test used to compare was two documents BOTH over the bound, timed, on the
      // theory that quadrupling the size must not quadruple the rejection cost. That measured 1.6ms
      // against 19.2ms on an idle box, a ratio of 12 against a bound of 12, so it was one scheduler
      // hiccup away from the same failure the billion-laughs test above was already producing.
      const paddedCii = (padBytes: number) =>
        `<?xml version="1.0"?><rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">` +
        `<rsm:SupplyChainTradeTransaction><SellerTradeParty><Name>Boulangerie Dupont</Name></SellerTradeParty>` +
        `</rsm:SupplyChainTradeTransaction><!--${'x'.repeat(padBytes)}--></rsm:CrossIndustryInvoice>`;

      const underBound = paddedCii(4 * 1024 * 1024);
      expect(Buffer.byteLength(underBound, 'utf-8')).toBeLessThan(5 * 1024 * 1024);
      const resultUnderBound = await extractReceivedInvoiceFields(
        new TextEncoder().encode(underBound),
        'application/xml',
        'huge.xml',
      );
      expect(resultUnderBound).toEqual({ syntax: 'CII', fields: { supplier: 'Boulangerie Dupont' } });

      const overBound = paddedCii(6 * 1024 * 1024);
      expect(Buffer.byteLength(overBound, 'utf-8')).toBeGreaterThan(5 * 1024 * 1024);
      const resultOverBound = await extractReceivedInvoiceFields(
        new TextEncoder().encode(overBound),
        'application/xml',
        'huge.xml',
      );
      expect(resultOverBound).toEqual({ syntax: null, fields: {} });
    });
  });
});

// The supplier files of #1544 and #1545, from our own CII and UBL builders with only the type code or a
// sign edited; Factur-X wraps the same CII in a PDF.
describe('received-invoices/extraction: credit notes and negative amounts', () => {
  const read = (xml: string) =>
    extractReceivedInvoiceFields(new TextEncoder().encode(xml), 'application/xml', 'supplier.xml');

  async function facturx(xml: string) {
    const { PDFDocument } = require('pdf-lib');
    const pdf = await PDFDocument.create();
    pdf.addPage([200, 200]);
    await pdf.attach(new TextEncoder().encode(xml), 'factur-x.xml', { mimeType: 'application/xml' });
    return extractReceivedInvoiceFields(await pdf.save(), 'application/pdf', 'supplier.pdf');
  }

  async function build(provider: typeof ciiFormatProvider) {
    const built = await provider.build(descriptor, DOCUMENT, SELLER, BUYER);
    return Buffer.from(built.bytes).toString('utf-8');
  }

  const withCode = (xml: string, code: string) =>
    xml.replace(/(<(?:\w+:)?(?:TypeCode|InvoiceTypeCode)>)380</, `$1${code}<`);

  /** The first line returns goods, and the net total goes negative with it. */
  const negate = (xml: string) =>
    xml
      .replace(/(<(?:\w+:)?(?:BilledQuantity|InvoicedQuantity)[^>]*>)/, '$1-')
      .replace(/(<(?:\w+:)?(?:GrandTotalAmount|PayableAmount)[^>]*>)/, '$1-');

  it('reads a 381 as a credit note in CII, UBL and Factur-X', async () => {
    const cii = withCode(await build(ciiFormatProvider), '381');
    const ubl = withCode(await build(ublFormatProvider), '381');

    for (const result of [await read(cii), await read(ubl), await facturx(cii)]) {
      expect(result.fields).toMatchObject({ documentKind: 'credit-note', documentTypeCode: '381' });
    }
  }, 60_000);

  it('keeps an unknown code without reading it as an invoice', async () => {
    const cii = await read(withCode(await build(ciiFormatProvider), '999'));
    const ubl = await read(withCode(await build(ublFormatProvider), '999'));

    for (const result of [cii, ubl]) {
      expect(result.fields.documentTypeCode).toBe('999');
      expect(result.fields).not.toHaveProperty('documentKind');
    }
  }, 60_000);

  it('keeps the sign of negative amounts in CII, UBL and Factur-X', async () => {
    const cii = negate(await build(ciiFormatProvider));
    const ubl = negate(await build(ublFormatProvider));

    const results = [await read(cii), await read(ubl), await facturx(cii)];

    expect(results.map((r) => r.syntax)).toEqual(['CII', 'UBL', 'FACTURX_CII']);
    for (const { fields } of results) {
      expect(fields.lines?.[0]).toMatchObject({ quantity: -10, unitPrice: 1200 });
      expect(fields.grossAmount).toBe(-16320);
    }
  }, 60_000);
});
