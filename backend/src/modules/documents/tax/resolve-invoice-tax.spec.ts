import {
  applyTaxResult,
  DomesticReverseChargeBuyerError,
  DomesticReverseChargeNotInForceError,
  extractCurrency,
  extractIssueDate,
  ForeignVatRateError,
  InvalidSalesTaxRateError,
  isInvoiceTaxBlockError,
  resolveInvoiceCrossBorderTax,
  UnresolvedBuyerCountryError,
  UnresolvedSellerCountryError,
  UnsupportedOssDestinationError,
} from './resolve-invoice-tax';
import { DocumentTaxResult } from './tax-engine';
import { ALL_TAX_SYSTEM_FILES } from './tax-systems/data/all';
import { TaxSystemRegistry } from './tax-systems/registry';
import { formatServerMessage, formatServerMessages } from '../messages/server-message';

const FR_DE_VALID_VAT = 'DE136695976'; // a widely-published, checksum-valid German VAT number

function dataWithLines(lines: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return { client: 'client-1', currency: 'EUR', lines, ...extra };
}

describe('resolveInvoiceCrossBorderTax — pure domestic: nothing changes', () => {
  it('FR→FR at 20% passes through untouched (same object reference, no engine call)', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '20' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'FR' },
      data,
    });
    expect(result.crossBorder).toBe(false);
    expect(result.data).toBe(data); // same reference — "rien ne change"
    expect(result.warnings).toEqual([]);
  });

  it('a rate foreign to the seller country is refused, named', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '19' }]);
    expect(() =>
      resolveInvoiceCrossBorderTax({ seller: { countryCode: 'FR' }, buyer: { countryCode: 'FR' }, data }),
    ).toThrow(ForeignVatRateError);
    expect(() =>
      resolveInvoiceCrossBorderTax({ seller: { countryCode: 'FR' }, buyer: { countryCode: 'FR' }, data }),
    ).toThrow(/19% chosen on line 1 is not one of FR's known VAT rates/);
  });

  it('a country with no known rate catalog (US) is left alone entirely — permissive', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '37' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US' },
      buyer: { countryCode: 'US' },
      data,
    });
    expect(result.crossBorder).toBe(false);
  });
});

// Issue #1158: a domestic sale in a SALES_TAX country runs the engine against the shipped US data
// (countries/data/us.json, section taxSystem), never the VAT fast path.
describe('resolveInvoiceCrossBorderTax: US domestic sales tax', () => {
  const usData = (vatRate: string) =>
    dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate }], { currency: 'USD' });
  const lineOf = (data: Record<string, unknown>) => (data.lines as Record<string, unknown>[])[0];

  it("CA seller, CA buyer, no rate typed: California's base rate (7.25%) and a warning that local taxes are not included", () => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', subdivision: 'CA' },
      buyer: { countryCode: 'US', subdivision: 'ca' },
      data: usData(''),
    });
    expect(result.crossBorder).toBe(false);
    expect(lineOf(result.data).vatRate).toBe('7.25');
    expect(lineOf(result.data).__crossBorderCategory).toBe('S');
    expect(result.warnings).toEqual([
      { key: 'documents.messages.tax.salesTaxStateRateApplied', params: { state: 'CA', rate: 7.25 } },
    ]);
  });

  it.each([
    ['2027-06-30', '4.2'],
    ['2027-07-01', '4.5'],
  ])('a South Dakota sale issued on %s takes the base rate in force that day (%s%%)', (issueDate, rate) => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', subdivision: 'SD' },
      buyer: { countryCode: 'US', subdivision: 'SD' },
      data: { ...usData(''), issueDate },
    });
    expect(lineOf(result.data).vatRate).toBe(rate);
  });

  it('a rate typed on the line stays as typed after a state rate change', () => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', subdivision: 'SD' },
      buyer: { countryCode: 'US', subdivision: 'SD' },
      data: { ...usData('4.2'), issueDate: '2027-07-01' },
    });
    expect(lineOf(result.data).vatRate).toBe('4.2');
  });

  it('a combined local rate looked up for the buyer replaces the base rate, and the warning names it', () => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', subdivision: 'CA' },
      buyer: { countryCode: 'US', subdivision: 'CA', localSalesTaxRate: 9.5 },
      data: usData(''),
    });
    expect(lineOf(result.data).vatRate).toBe('9.5');
    expect(lineOf(result.data).__crossBorderCategory).toBe('S');
    expect(result.warnings).toEqual([
      { key: 'documents.messages.tax.salesTaxLocalRateApplied', params: { state: 'CA', rate: 9.5 } },
    ]);
  });

  it('a rate typed on the line is kept as typed, with no warning', () => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', subdivision: 'CA' },
      buyer: { countryCode: 'US', subdivision: 'CA' },
      data: usData('9.5'),
    });
    expect(lineOf(result.data).vatRate).toBe('9.5');
    expect(result.warnings).toEqual([]);
  });

  it('an exempt client: 0%, category E, its certificate number in the reason and in the printed mentions', () => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', subdivision: 'TX' },
      buyer: { countryCode: 'US', subdivision: 'TX', taxExemptionCertificate: ' 01-2345678 ' },
      data: usData('8.25'),
    });
    expect(lineOf(result.data).vatRate).toBe('0');
    expect(lineOf(result.data).__crossBorderCategory).toBe('E');
    expect(lineOf(result.data).__crossBorderExemptionReason).toBe(
      'Exempt from sales tax: exemption certificate 01-2345678',
    );
    const mentions = result.data.__crossBorderMentions as { code: string }[];
    expect(mentions.map((m) => m.code)).toEqual(['SALES_TAX_EXEMPT']);
    expect(result.warnings).toEqual([]);
  });

  it('a client with no state and no rate typed: no tax, and a warning naming what to fix', () => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', subdivision: 'CA' },
      buyer: { countryCode: 'US' },
      data: usData(''),
    });
    expect(lineOf(result.data).vatRate).toBe('0');
    expect(lineOf(result.data).__crossBorderCategory).toBe('O');
    expect(result.warnings).toEqual([{ key: 'documents.messages.tax.salesTaxBuyerStateMissing' }]);
  });

  it.each(['AA', 'AE', 'AP'])(
    'a client with US military state code %s and no rate typed: 0% out-of-scope with no state-rate or missing-state warning',
    (state) => {
      const crossState = resolveInvoiceCrossBorderTax({
        seller: { countryCode: 'US', subdivision: 'CA' },
        buyer: { countryCode: 'US', subdivision: state },
        data: usData(''),
      });
      expect(lineOf(crossState.data).vatRate).toBe('0');
      expect(lineOf(crossState.data).__crossBorderCategory).toBe('O');
      expect(crossState.warnings).toEqual([]);

      const sameSubdivision = resolveInvoiceCrossBorderTax({
        seller: { countryCode: 'US', subdivision: state },
        buyer: { countryCode: 'US', subdivision: state },
        data: usData(''),
      });
      expect(lineOf(sameSubdivision.data).vatRate).toBe('0');
      expect(lineOf(sameSubdivision.data).__crossBorderCategory).toBe('O');
      expect(sameSubdivision.warnings).toEqual([]);
    },
  );

  it('a rate that is not a percentage is refused, named, never read as 0', () => {
    const input = {
      seller: { countryCode: 'US', subdivision: 'CA' },
      buyer: { countryCode: 'US', subdivision: 'CA' },
      data: usData('fr-standard'),
    };
    const run = () => resolveInvoiceCrossBorderTax(input);
    expect(run).toThrow(InvalidSalesTaxRateError);
    expect(run).toThrow(/"fr-standard" on line 1 is not a percentage/);
    try {
      run();
    } catch (error) {
      expect(isInvoiceTaxBlockError(error)).toBe(true);
    }
  });
});

// The DELICATE HALF this defect's fix required (see resolve-invoice-tax.ts's own header, "ONE
// exception"): a DOMESTIC seller under a non-STANDARD tax scheme must still see the exemption, while
// a seller with no scheme (or 'STANDARD') must stay COMPLETELY untouched — same object reference, not
// merely deep-equal. `tax-engine.spec.ts` already proves the underlying ENGINE branch
// (`domesticVat`'s FRANCHISE_BASE case) in isolation; these tests prove the WIRING actually reaches it
// for a real domestic send, which is exactly the gap that let an exempt company be charged VAT.
describe('resolveInvoiceCrossBorderTax — domestic seller under a non-STANDARD tax scheme (franchise/exempt)', () => {
  it('FR→FR, seller taxScheme FRANCHISE_BASE: every line is rewritten to 0%, category E, art. 293 B mention', () => {
    const data = dataWithLines([
      { description: 'Consulting', quantity: 2, unitPrice: 500, vatRate: '20' },
      { description: 'More consulting', quantity: 1, unitPrice: 100, vatRate: '10' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR', taxScheme: 'FRANCHISE_BASE' },
      buyer: { countryCode: 'FR' },
      data,
    });
    expect(result.crossBorder).toBe(false); // still a DOMESTIC invoice, never treated as cross-border
    expect(result.data).not.toBe(data); // this IS a rewrite, unlike the ordinary domestic no-op
    const lines = result.data.lines as Record<string, unknown>[];
    expect(lines[0].vatRate).toBe('0');
    expect(lines[0].__crossBorderCategory).toBe('E');
    expect(lines[1].vatRate).toBe('0');
    expect(lines[1].__crossBorderCategory).toBe('E');
    const mentions = result.data.__crossBorderMentions as { code: string; text: string }[];
    expect(mentions.map((m) => m.code)).toContain('FR_293B');
    expect(mentions.map((m) => m.text)).toContain('TVA non applicable, art. 293 B du CGI');
    // Deduplicated document-level, exactly like the cross-border branch does — not once per line.
    expect(mentions).toHaveLength(1);
    expect(result.warnings).toEqual([]);
  });

  it('PT→PT, seller taxScheme FRANCHISE_BASE: the CIVA art. 57.º n.º 2 wording, never the generic one', () => {
    const data = dataWithLines([{ description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '23' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'PT', taxScheme: 'FRANCHISE_BASE' },
      buyer: { countryCode: 'PT' },
      data,
    });
    const lines = result.data.lines as Record<string, unknown>[];
    expect(lines[0].vatRate).toBe('0');
    const mentions = result.data.__crossBorderMentions as { code: string; text: string }[];
    expect(mentions.map((m) => m.text)).toContain('IVA - regime de isenção');
  });

  it('DE→DE, seller taxScheme FRANCHISE_BASE: the § 19 UStG mention', () => {
    const data = dataWithLines([{ description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '19' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'DE', taxScheme: 'FRANCHISE_BASE' },
      buyer: { countryCode: 'DE' },
      data,
    });
    const mentions = result.data.__crossBorderMentions as { code: string; text: string }[];
    expect(mentions.map((m) => m.code)).toContain('DE_KLEINUNTERNEHMER');
    expect(mentions.map((m) => m.text)).toContain('Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG');
  });

  it('a seller country with NO known VAT/GST tax system (US) is left COMPLETELY untouched, with a named warning — never a silent guess', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '37' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'US', taxScheme: 'FRANCHISE_BASE' },
      buyer: { countryCode: 'US' },
      data,
    });
    expect(result.crossBorder).toBe(false);
    expect(result.data).toBe(data); // same reference — nothing this catalog can safely rewrite
    expect(formatServerMessages(result.warnings).join(' ')).toMatch(
      /no VAT\/GST tax system is known for its own country/,
    );
    // The params carry values only: the scheme and the country, never a sentence or a fallback phrase.
    expect(result.warnings[0]).toEqual({
      key: 'documents.messages.tax.exemptCountryUnsupported',
      params: { scheme: 'FRANCHISE_BASE', country: 'US' },
    });
  });

  // NON-REGRESSION — DoD's own requirement: an ORDINARY (non-exempt) domestic seller must be
  // completely unaffected by any of the above, including the SAME OBJECT REFERENCE, not merely deep
  // equality — the exact guarantee `ResolveInvoiceCrossBorderTaxResult.data`'s own doc comment makes.
  it('a NORMAL seller (no taxScheme at all) is byte-identical to before this fix — same object reference', () => {
    const data = dataWithLines([{ description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '20' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'FR' },
      data,
    });
    expect(result.data).toBe(data);
    expect((result.data.lines as Record<string, unknown>[])[0].vatRate).toBe('20');
  });

  it('a seller explicitly marked taxScheme STANDARD is treated exactly like no scheme at all — same object reference', () => {
    const data = dataWithLines([{ description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '20' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR', taxScheme: 'STANDARD' },
      buyer: { countryCode: 'FR' },
      data,
    });
    expect(result.data).toBe(data);
  });
});

describe('resolveInvoiceCrossBorderTax — unresolved buyer country: hard block, never a silent 0%', () => {
  it('a buyer with no country at all blocks, named', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '20' }]);
    expect(() => resolveInvoiceCrossBorderTax({ seller: { countryCode: 'FR' }, buyer: {}, data })).toThrow(
      UnresolvedBuyerCountryError,
    );
    expect(() => resolveInvoiceCrossBorderTax({ seller: { countryCode: 'FR' }, buyer: {}, data })).toThrow(
      /buyer's country could not be determined/,
    );
  });

  it('an unresolvable free-text buyer country ("Nowhereland") blocks the same way', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '20' }]);
    expect(() =>
      resolveInvoiceCrossBorderTax({
        seller: { countryCode: 'FR' },
        buyer: { country: 'Nowhereland' },
        data,
      }),
    ).toThrow(UnresolvedBuyerCountryError);
  });
});

// USER DECISION (2026-09-01, "the seller's own unresolved country used to silently fall back to
// 'FR'", now RESOLVED) — symmetric to the buyer block above: this function used to fall
// back to `'FR'` for an unresolvable SELLER country, the SAME class of bug the buyer block already
// exists to prevent. MUTATION TARGET: reinstating `?? 'FR'` on `sellerCC`
// makes every test in this block pass with the OLD, silent behaviour instead of throwing — this is
// exactly what a reviewer should watch for.
describe("resolveInvoiceCrossBorderTax — unresolved SELLER country: hard block, never a silent 'FR'", () => {
  it('a seller with no country at all blocks, named — even for a pure-domestic-looking send', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '20' }]);
    expect(() => resolveInvoiceCrossBorderTax({ seller: {}, buyer: { countryCode: 'FR' }, data })).toThrow(
      UnresolvedSellerCountryError,
    );
    expect(() => resolveInvoiceCrossBorderTax({ seller: {}, buyer: { countryCode: 'FR' }, data })).toThrow(
      /seller's own country could not be determined/,
    );
  });

  it('an unresolvable free-text seller country ("Nowhereland") blocks the same way', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '20' }]);
    expect(() =>
      resolveInvoiceCrossBorderTax({
        seller: { country: 'Nowhereland' },
        buyer: { countryCode: 'FR' },
        data,
      }),
    ).toThrow(UnresolvedSellerCountryError);
  });

  it('a NORMAL, resolvable FR seller is completely unaffected — regression guard', () => {
    const data = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '20' }]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'FR' },
      data,
    });
    expect(result.crossBorder).toBe(false);
    expect(result.data).toBe(data);
  });
});

describe('resolveInvoiceCrossBorderTax — FR→DE B2B, valid VAT: reverse charge replaces the line', () => {
  it('0%, category AE, mention art. 196, buyer VAT number carried through', () => {
    const data = dataWithLines([
      { description: 'Consulting', quantity: 1, unitPrice: 1000, vatRate: '20', supplyType: 'SERVICES' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      buyerVat: { value: FR_DE_VALID_VAT, validationStatus: 'VALID' },
      data,
    });
    expect(result.crossBorder).toBe(true);
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('0');
    expect(line.__crossBorderCategory).toBe('AE');
    const mentions = result.data.__crossBorderMentions as { code: string; text: string }[];
    expect(mentions.map((m) => m.code)).toContain('REVERSE_CHARGE');
    expect(mentions.map((m) => m.text)).toContain(
      'Autoliquidation / Reverse charge — Art. 196 Directive 2006/112/EC',
    );
    expect(result.warnings).toEqual([]);
  });

  it('FR→DE B2B GOODS with valid VAT: intra-Community supply, category K, art. 138', () => {
    const data = dataWithLines([
      { description: 'Widgets', quantity: 10, unitPrice: 50, vatRate: '20', supplyType: 'GOODS' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      buyerVat: { value: FR_DE_VALID_VAT, validationStatus: 'VALID' },
      data,
    });
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('0');
    expect(line.__crossBorderCategory).toBe('K');
    const mentions = result.data.__crossBorderMentions as { code: string; text: string }[];
    expect(mentions.map((m) => m.text)).toContain('Intra-Community supply — Art. 138 Directive 2006/112/EC');
  });
});

describe('resolveInvoiceCrossBorderTax — FR→US export: G/O, art. 146', () => {
  it('goods → category G, 0%, export mention art. 146', () => {
    const data = dataWithLines([
      { description: 'Hardware', quantity: 1, unitPrice: 500, vatRate: '20', supplyType: 'GOODS' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'US' },
      data,
    });
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('0');
    expect(line.__crossBorderCategory).toBe('G');
    const mentions = result.data.__crossBorderMentions as { code: string; text: string }[];
    expect(mentions.map((m) => m.text)).toContain('Export — zero-rated, Art. 146 Directive 2006/112/EC');
  });

  it('services → category O, 0%, out-of-scope mention', () => {
    const data = dataWithLines([
      { description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '20', supplyType: 'SERVICES' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'US' },
      data,
    });
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('0');
    expect(line.__crossBorderCategory).toBe('O');
  });
});

// OSS follow-up (2026-09-01): DE used to be the textbook example of "no destination
// rate table" — the OSS gate's own error message names it verbatim (see resolve-invoice-tax.ts's own
// header, "OSS with no destination rate table"). Germany's real standard VAT rate (19%) was read
// from the European Commission's TEDB (`countries/data/de.json (section "taxSystem")`'s own `provenance`) along
// with all 26 other EU member states — DE no longer blocks. The BLOCK MECHANISM itself is still
// exercised below, via dependency injection, against a registry that genuinely has no destination
// file — proving the gate did not get weakened, only the real-world DE gap got closed.
//
// CORRECTED (2026-09-21): every case in this block used to assert DE's 19% for a seller that had
// declared NOTHING about its intra-Community distance sales. Destination taxation is only ONE of the
// two answers Directive 2006/112/EC gives — art. 59c(1) disapplies art. 33(a), leaving the sale
// taxable in FRANCE at 20%, while the seller's EU-wide distance sales stay under EUR 10 000 and it
// has not opted in under art. 59c(3). So the fixtures now DECLARE `distanceSalesRegime:
// 'DESTINATION'` (threshold crossed, or option exercised) — which is what makes 19% the correct
// expectation here rather than an assumption. Nothing else about these cases changed; the ORIGIN half
// of the same sale, and the block a seller that declared nothing now gets, live in
// `distance-sales-regime.spec.ts`.
describe('resolveInvoiceCrossBorderTax — FR→DE B2C GOODS: OSS now resolves a REAL destination rate', () => {
  it('19% (DE’s real TEDB-sourced standard rate), category S, never the seller’s own 20%', () => {
    const data = dataWithLines([
      { description: 'Widgets', quantity: 1, unitPrice: 100, vatRate: '20', supplyType: 'GOODS' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR', distanceSalesRegime: 'DESTINATION' },
      buyer: { countryCode: 'DE' },
      data,
    });
    expect(result.crossBorder).toBe(true);
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('19'); // DE's real standard rate, never FR's 20% and never invented
    expect(line.__crossBorderCategory).toBe('S');
    // CORRECTED (2026-09-21) from `toEqual([])`: this branch can only ever resolve the DESTINATION's
    // STANDARD rate (no `reducedRates` are sourced for DE, and a line carries no product
    // classification to select one against — see `tax-engine.ts#ossDestinationVat`), so it now SAYS
    // so instead of rewriting the rate in silence. The emptiness this used to assert was the
    // silence, not a proof that nothing was wrong.
    expect(result.warnings).toHaveLength(1);
    expect(formatServerMessage(result.warnings[0])).toMatch(/STANDARD VAT rate \(19%\)/);
  });

  it('re-resolving the already-resolved 19% OSS line is stable (idempotence — the same property the B2B paths already prove)', () => {
    const draft = dataWithLines([
      { description: 'Widgets', quantity: 2, unitPrice: 500, vatRate: '20', supplyType: 'GOODS' },
    ]);
    const parties = {
      seller: { countryCode: 'FR', distanceSalesRegime: 'DESTINATION' as const },
      buyer: { countryCode: 'DE' },
    };
    const firstPass = resolveInvoiceCrossBorderTax({ ...parties, data: draft });
    const secondPass = resolveInvoiceCrossBorderTax({ ...parties, data: firstPass.data });
    expect(secondPass.data).toEqual(firstPass.data);
    const line = (secondPass.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('19');
  });

  it('FR→DE B2B (valid VAT) is UNCHANGED — the OSS branch never fires for B2B, reverse charge still applies', () => {
    const data = dataWithLines([
      { description: 'Widgets', quantity: 10, unitPrice: 50, vatRate: '20', supplyType: 'GOODS' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      buyerVat: { value: FR_DE_VALID_VAT, validationStatus: 'VALID' },
      data,
    });
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('0'); // intra-Community supply, never DE's 19% and never OSS
    expect(line.__crossBorderCategory).toBe('K');
  });
});

// The block mechanism itself, proven independently of whether any REAL country happens to be
// uncatalogued today: a registry built from a subset of files (FR only) has no DE profile, so the
// exact same gate `resolve-invoice-tax.ts` holds for the real (uncatalogued) case still fires here —
// this is what stays true even with the real-world DE/EU gap closed entirely.
describe('resolveInvoiceCrossBorderTax — the OSS block itself still fires for ANY uncatalogued destination', () => {
  it('a registry with no DE file (dependency-injected) still blocks FR→DE B2C GOODS, named', () => {
    const frOnly = ALL_TAX_SYSTEM_FILES.filter((f) => f.countryCode === 'FR');
    const registry = new TaxSystemRegistry(frOnly);
    const data = dataWithLines([
      { description: 'Widgets', quantity: 1, unitPrice: 100, vatRate: '20', supplyType: 'GOODS' },
    ]);
    // DESTINATION declared (see this file's own note above the previous describe): a seller taxing at
    // ORIGIN would never need DE's rate table at all, so asking it for one would be the wrong test —
    // `distance-sales-regime.spec.ts` proves that half.
    const seller = { countryCode: 'FR', distanceSalesRegime: 'DESTINATION' as const };
    expect(() =>
      resolveInvoiceCrossBorderTax(
        { seller, buyer: { countryCode: 'DE' }, data },
        { taxSystemRegistry: registry },
      ),
    ).toThrow(UnsupportedOssDestinationError);
    expect(() =>
      resolveInvoiceCrossBorderTax(
        { seller, buyer: { countryCode: 'DE' }, data },
        { taxSystemRegistry: registry },
      ),
    ).toThrow(/no VAT rate table is known for DE/);
  });

  it('B2C SERVICES (not goods) to DE does not need a destination table — taxed at the seller rate', () => {
    const data = dataWithLines([
      { description: 'Consulting', quantity: 1, unitPrice: 100, vatRate: '20', supplyType: 'SERVICES' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      data,
    });
    expect(result.crossBorder).toBe(true);
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.__crossBorderCategory).toBe('S');
    expect(line.vatRate).toBe('20');
  });

  /**
   * THE MUTATION TARGET: a French seller charging a REDUCED rate (10%, "taux intermédiaire", CGI art.
   * 278 bis/279) on a service sold to a German consumer used to have that rate silently REWRITTEN to
   * FR's own 20% standard rate — `resolveInvoiceCrossBorderTax` never populated `taxRateHint`, so
   * `tax-engine.ts#domesticVat` fell back to `sys.standardRate` unconditionally. This is a genuine
   * over-charge to the final consumer, and a divergence between the accepted quote and the invoice
   * actually sent — never merely a display quirk.
   */
  it('B2C SERVICES to DE at a REDUCED French rate (10%, "taux intermédiaire") is PRESERVED — never rewritten to the 20% standard rate', () => {
    const data = dataWithLines([
      {
        description: 'Chauffage au bois',
        quantity: 1,
        unitPrice: 100,
        vatRate: '10',
        supplyType: 'SERVICES',
      },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      data,
    });
    expect(result.crossBorder).toBe(true);
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.__crossBorderCategory).toBe('S');
    expect(line.vatRate).toBe('10'); // never "20"
  });

  it("B2C SERVICES to DE with a rate not in the seller's own catalog: falls back to the standard rate, with a NAMED warning, never silently", () => {
    const data = dataWithLines([
      {
        description: 'Consulting',
        quantity: 1,
        unitPrice: 100,
        vatRate: 'not-a-real-rate',
        supplyType: 'SERVICES',
      },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      data,
    });
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('20'); // FR's own standard-rate fallback
    expect(formatServerMessages(result.warnings).join(' ')).toMatch(/not one of FR's known VAT rates/);
  });

  it("a DESTINATION-regime GOODS line (OSS) is UNAFFECTED by taxRateHint resolution — its own rate is still the destination country's standard rate", () => {
    const data = dataWithLines([
      { description: 'Widgets', quantity: 1, unitPrice: 100, vatRate: '10', supplyType: 'GOODS' },
    ]);
    // DESTINATION declared — art. 33(a) applies, so the seller's own 10% is genuinely irrelevant. The
    // ORIGIN counterpart (where that same 10% IS the rate charged) is proven in
    // `distance-sales-regime.spec.ts`.
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR', distanceSalesRegime: 'DESTINATION' },
      buyer: { countryCode: 'DE' },
      data,
    });
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.vatRate).toBe('19'); // DE's own standard rate (OSS) — the seller's "10" is irrelevant here
  });
});

describe('resolveInvoiceCrossBorderTax — a syntactically wrong VAT number never unlocks B2B', () => {
  it('an invalid-syntax buyer VAT number is treated as B2C, with a named warning', () => {
    const data = dataWithLines([
      { description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '20', supplyType: 'SERVICES' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      buyerVat: { value: 'DE000000000', validationStatus: 'VALID' }, // fails the DE checksum
      data,
    });
    // Services, B2C, EU union → falls back to domesticVat (seller's own rate) per tax-engine.ts —
    // never reverse-charged for a buyer this function refused to call B2B.
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.__crossBorderCategory).not.toBe('AE');
    expect(formatServerMessages(result.warnings).join(' ')).toMatch(/not syntactically valid/);
  });

  it('a syntactically valid but unverified (VIES) VAT number is treated as B2C, with a named warning', () => {
    const data = dataWithLines([
      { description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '20', supplyType: 'SERVICES' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      buyerVat: { value: FR_DE_VALID_VAT, validationStatus: null },
      data,
    });
    const line = (result.data.lines as Record<string, unknown>[])[0];
    expect(line.__crossBorderCategory).not.toBe('AE');
    expect(formatServerMessages(result.warnings).join(' ')).toMatch(/has no stored verification verdict yet/);
    // The params carry values only: the sentence itself lives in the catalog, so no English phrase
    // travels as a param (see `messages.en.ts`'s own header).
    expect(result.warnings[0].params).toEqual({ vatNumber: FR_DE_VALID_VAT });
  });

  it('a VAT number the member state did not confirm carries the stored status CODE, never a phrase', () => {
    const data = dataWithLines([
      { description: 'Consulting', quantity: 1, unitPrice: 500, vatRate: '20', supplyType: 'SERVICES' },
    ]);
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      buyerVat: { value: FR_DE_VALID_VAT, validationStatus: 'INVALID' },
      data,
    });
    expect(result.warnings[0].key).toBe('documents.messages.tax.buyerVatUnverified');
    expect(result.warnings[0].params).toEqual({ vatNumber: FR_DE_VALID_VAT, status: 'INVALID' });
  });
});

/**
 * The SURGICAL FIX: the resolved treatment is now PERSISTED at "sending"
 * (`actions/async-send.ts`'s own `preflight` header — the resolution the preflight computes REPLACES
 * the "sending" document's own `data`, it is no longer discarded) and re-resolved AGAIN at
 * `deliver()` (`invoice-actions.ts`'s own header) — and a "send_failed" retry re-submits the
 * document's OWN, already-resolved `data` as if it were a fresh draft (document-list.tsx's `getData`
 * reads the CURRENT persisted instance). None of that is safe unless resolving an ALREADY-RESOLVED
 * line a second time reproduces the EXACT SAME treatment — this is what makes it safe, proven here by
 * actually feeding a first pass's own output back in as the second pass's input, rather than merely
 * asserted in a comment. It holds by construction: `supplyType` and the seller/buyer identity passed
 * alongside `data` (never through it) decide every branch except one — the seller-taxed B2C-services
 * branch DOES read a line's `vatRate` (as `taxRateHint`, see the module's own header), but only to
 * resolve it against the SELLER's own catalog, a DETERMINISTIC function of (seller country, stored
 * value): re-resolving the first pass's own written-back `vatRate` (itself always a real percentage
 * from that same catalog) reproduces the identical percentage every time, so the round trip still
 * holds — see the reduced-rate test further below, where this actually matters (an idempotence proof
 * at the seller's own STANDARD rate alone could never tell a preserved reduced rate apart from a
 * silently-substituted standard one).
 */
describe('resolveInvoiceCrossBorderTax — idempotence: re-resolving an ALREADY-RESOLVED line is stable', () => {
  it("FR→DE B2B SERVICES (reverse charge): feeding the first pass's own result back in as the second pass's input reproduces it byte-for-byte", () => {
    const draft = dataWithLines([
      {
        description: 'Conseil stratégique',
        quantity: 1,
        unitPrice: 12000,
        vatRate: '20',
        supplyType: 'SERVICES',
      },
    ]);
    const parties = {
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'DE' },
      buyerVat: { value: FR_DE_VALID_VAT, validationStatus: 'VALID' },
    };

    const firstPass = resolveInvoiceCrossBorderTax({ ...parties, data: draft });
    expect(firstPass.crossBorder).toBe(true);
    const firstLine = (firstPass.data.lines as Record<string, unknown>[])[0];
    expect(firstLine.vatRate).toBe('0'); // never the drafted "20"
    expect(firstLine.__crossBorderCategory).toBe('AE');

    // THE re-resolution: same seller/buyer identity, but `data` is now the FIRST pass's own output
    // (0%, AE, `__crossBorderCategory` already on the line) — exactly what `deliver()` and a
    // send_failed retry's own preflight actually see.
    const secondPass = resolveInvoiceCrossBorderTax({ ...parties, data: firstPass.data });

    expect(secondPass.crossBorder).toBe(true);
    expect(secondPass.data).toEqual(firstPass.data);
    expect(secondPass.warnings).toEqual(firstPass.warnings);
    const secondLine = (secondPass.data.lines as Record<string, unknown>[])[0];
    expect(secondLine.vatRate).toBe('0');
    expect(secondLine.__crossBorderCategory).toBe('AE');
  });

  it('FR→DE B2C SERVICES (seller-rate fallback, category S, never reverse-charged): re-resolving the already-resolved 20% line is stable too', () => {
    const draft = dataWithLines([
      { description: 'Consulting', quantity: 1, unitPrice: 100, vatRate: '20', supplyType: 'SERVICES' },
    ]);
    const parties = { seller: { countryCode: 'FR' }, buyer: { countryCode: 'DE' } };

    const firstPass = resolveInvoiceCrossBorderTax({ ...parties, data: draft });
    const secondPass = resolveInvoiceCrossBorderTax({ ...parties, data: firstPass.data });

    expect(secondPass.data).toEqual(firstPass.data);
  });

  // The case an idempotence proof AT the standard rate alone cannot tell apart from a silent
  // substitution: re-resolving a REDUCED rate must reproduce the SAME reduced rate, not converge onto
  // the seller's own standard one.
  it('FR→DE B2C SERVICES at a REDUCED French rate (10%): re-resolving the already-resolved line reproduces 10%, never drifts to 20%', () => {
    const draft = dataWithLines([
      {
        description: 'Chauffage au bois',
        quantity: 1,
        unitPrice: 100,
        vatRate: '10',
        supplyType: 'SERVICES',
      },
    ]);
    const parties = { seller: { countryCode: 'FR' }, buyer: { countryCode: 'DE' } };

    const firstPass = resolveInvoiceCrossBorderTax({ ...parties, data: draft });
    const firstLine = (firstPass.data.lines as Record<string, unknown>[])[0];
    expect(firstLine.vatRate).toBe('10');

    const secondPass = resolveInvoiceCrossBorderTax({ ...parties, data: firstPass.data });
    const secondLine = (secondPass.data.lines as Record<string, unknown>[])[0];
    expect(secondLine.vatRate).toBe('10');
    expect(secondPass.data).toEqual(firstPass.data);
  });

  it('domestic FR→FR: re-resolving stays a pure no-op both times — the SAME object reference, not merely an equal one', () => {
    const draft = dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '20' }]);
    const parties = { seller: { countryCode: 'FR' }, buyer: { countryCode: 'FR' } };

    const firstPass = resolveInvoiceCrossBorderTax({ ...parties, data: draft });
    const secondPass = resolveInvoiceCrossBorderTax({ ...parties, data: firstPass.data });

    expect(firstPass.data).toBe(draft);
    expect(secondPass.data).toBe(firstPass.data);
  });
});

describe('extractIssueDate', () => {
  it("reads the invoice's own issueDate, never the server clock", () => {
    const result = extractIssueDate({ issueDate: '2026-03-15' });
    expect(result.toISOString().slice(0, 10)).toBe('2026-03-15');
  });

  it('falls back to now for a missing issueDate', () => {
    const before = Date.now();
    const result = extractIssueDate({});
    expect(result.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('falls back to now for an unparseable issueDate rather than propagating an Invalid Date', () => {
    const result = extractIssueDate({ issueDate: 'not-a-date' });
    expect(Number.isNaN(result.getTime())).toBe(false);
  });
});

describe('extractCurrency', () => {
  it("reads the invoice's own currency, uppercased", () => {
    expect(extractCurrency({ currency: 'pln' })).toBe('PLN');
    expect(extractCurrency({ currency: 'USD' })).toBe('USD');
  });

  it('falls back to EUR for a missing or blank currency — same default compute-totals.ts uses', () => {
    expect(extractCurrency({})).toBe('EUR');
    expect(extractCurrency({ currency: '   ' })).toBe('EUR');
    expect(extractCurrency({ currency: 42 })).toBe('EUR');
  });
});

describe('applyTaxResult — invariant guards against a misaligned or malformed DocumentTaxResult', () => {
  function fakeResult(lines: DocumentTaxResult['lines']): DocumentTaxResult {
    return { lines, reportingFlags: [], mentions: [], buyerSelfAssess: false };
  }

  const oneComponentTreatment = {
    components: [
      { taxSystem: 'VAT' as const, name: 'VAT', category: 'S' as const, rate: 20, jurisdiction: 'FR' },
    ],
    buyerSelfAssess: false,
    reportingFlags: [],
    mentions: [],
  };

  it('rewrites a row from its matching single-component treatment — the ordinary case', () => {
    const rows = [{ description: 'x' }];
    const result = fakeResult([{ lineId: '0', treatment: oneComponentTreatment }]);

    const { rows: clonedRows } = applyTaxResult(rows, result);

    expect(clonedRows[0].vatRate).toBe('20');
    expect(clonedRows[0].__crossBorderCategory).toBe('S');
  });

  it('refuses (never silently drops a row) when the engine returns fewer/more line results than rows', () => {
    const rows = [{ description: 'a' }, { description: 'b' }];
    const result = fakeResult([{ lineId: '0', treatment: oneComponentTreatment }]); // only 1, for 2 rows

    expect(() => applyTaxResult(rows, result)).toThrow(/returned 1 line result\(s\) for 2 invoice line/);
  });

  it('refuses (never TypeErrors on an empty array) when a treatment has ZERO components', () => {
    const rows = [{ description: 'x' }];
    const result = fakeResult([{ lineId: '0', treatment: { ...oneComponentTreatment, components: [] } }]);

    expect(() => applyTaxResult(rows, result)).toThrow(/returned 0 tax component\(s\) for line 1/);
  });

  it('refuses (never silently under-taxes with only the first) when a treatment has TWO components', () => {
    const rows = [{ description: 'x' }];
    const twoComponents = {
      ...oneComponentTreatment,
      components: [...oneComponentTreatment.components, { ...oneComponentTreatment.components[0], rate: 5 }],
    };
    const result = fakeResult([{ lineId: '0', treatment: twoComponents }]);

    expect(() => applyTaxResult(rows, result)).toThrow(/returned 2 tax component\(s\) for line 1/);
  });
});

describe('resolveInvoiceCrossBorderTax: domestic reverse charge (issue #1311)', () => {
  const WASTE = 'waste-and-scrap-materials';
  const flagged = (key: string) => ({
    description: 'x',
    quantity: 1,
    unitPrice: 100,
    vatRate: '23',
    domesticReverseChargeCategory: key,
  });
  const plain = { description: 'y', quantity: 1, unitPrice: 100, vatRate: '23' };
  const resolve = (
    lines: Record<string, unknown>[],
    extra: { country?: string; issueDate?: string; exempt?: boolean; isPrivateIndividual?: boolean } = {},
  ) => {
    const countryCode = extra.country ?? 'PT';
    return resolveInvoiceCrossBorderTax({
      seller: { countryCode, ...(extra.exempt ? { taxScheme: 'FRANCHISE_BASE' as const } : {}) },
      buyer: { countryCode, isPrivateIndividual: extra.isPrivateIndividual },
      data: dataWithLines(lines, { issueDate: extra.issueDate ?? '2026-09-01' }),
    });
  };
  const rowsOf = (data: Record<string, unknown>) => data.lines as Record<string, unknown>[];

  it('sends the flagged line at 0% AE with the reverse-charge mention, the other line untouched', () => {
    const result = resolve([plain, flagged(WASTE)]);

    expect(result.crossBorder).toBe(false);
    expect(rowsOf(result.data)[0]).toEqual(plain);
    expect(rowsOf(result.data)[1]).toMatchObject({
      vatRate: '0',
      __crossBorderCategory: 'AE',
      __crossBorderExemptionReason: 'VATEX-EU-AE',
      __domesticReverseChargeCategory: WASTE,
    });
    expect((result.data.__crossBorderMentions as { text: string }[]).map((m) => m.text)).toEqual([
      'IVA - autoliquidação',
    ]);
  });

  it('refuses a private individual', () => {
    expect(() => resolve([flagged(WASTE)], { isPrivateIndividual: true })).toThrow(
      DomesticReverseChargeBuyerError,
    );
  });

  it('refuses the verba 2.42 works before 2 July 2026, and accepts them from that day', () => {
    const line = flagged('pt-construction-list-i-item-2-42');
    expect(() => resolve([line], { issueDate: '2026-07-01' })).toThrow(DomesticReverseChargeNotInForceError);
    expect(rowsOf(resolve([line], { issueDate: '2026-07-02' }).data)[0].vatRate).toBe('0');
  });

  it.each([
    'it-mobile-network-terminal-equipment',
    'it-consumer-electronics-preretail',
    'greenhouse-gas-and-energy-certificates',
    'gas-and-electricity-to-reseller',
  ])('applies the Italian %s category through 2030-12-31, and refuses it from 2031', (key) => {
    const line = { ...flagged(key), vatRate: '22' };
    for (const issueDate of ['2027-03-15', '2030-12-31']) {
      const [row] = rowsOf(resolve([line], { country: 'IT', issueDate }).data);
      expect(row, issueDate).toMatchObject({ vatRate: '0', __crossBorderCategory: 'AE' });
    }
    expect(() => resolve([line], { country: 'IT', issueDate: '2031-01-01' })).toThrow(
      DomesticReverseChargeNotInForceError,
    );
  });

  it('leaves a franchise seller on the franchise treatment', () => {
    const row = rowsOf(resolve([flagged(WASTE)], { exempt: true }).data)[0];
    expect(row.__crossBorderCategory).toBe('E');
    expect(row).not.toHaveProperty('__domesticReverseChargeCategory');
  });

  it('ignores a category the seller country does not catalogue', () => {
    const lines = [flagged('not-a-category')];
    expect(rowsOf(resolve(lines).data)).toEqual(lines);
  });

  it('still refuses a foreign rate on an ordinary line, naming its own number', () => {
    expect(() => resolve([flagged(WASTE), { ...plain, vatRate: '19' }])).toThrow(/19% chosen on line 2/);
  });
});

describe('resolveInvoiceCrossBorderTax: Swiss domestic reverse charge', () => {
  it('sends a CH to CH line naming emission rights at 0% AE with the Swiss mention', () => {
    const flagged = {
      description: 'x',
      quantity: 1,
      unitPrice: 100,
      vatRate: '8.1',
      domesticReverseChargeCategory: 'greenhouse-gas-and-energy-certificates',
    };
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'CH' },
      buyer: { countryCode: 'CH' },
      data: dataWithLines([flagged], { issueDate: '2026-09-01' }),
    });

    const [line] = result.data.lines as Record<string, unknown>[];
    expect(line).toMatchObject({ vatRate: '0', __crossBorderCategory: 'AE' });
    expect((result.data.__crossBorderMentions as { text: string }[]).map((m) => m.text)).toEqual([
      'Bezugsteuer: steuerpflichtig ist der Empfänger (Art. 45 Abs. 1 Bst. e MWSTG) / ' +
        'Impôt sur les acquisitions dû par le destinataire (art. 45 al. 1 let. e LTVA)',
    ]);
  });
});

describe('resolveInvoiceCrossBorderTax: a Swiss seller outside the VAT register', () => {
  const lines = [{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '8.1' }];

  it.each([
    ['at home', 'CH', 'SERVICES'],
    ['in Liechtenstein', 'LI', 'GOODS'],
    ['exporting goods', 'DE', 'GOODS'],
    ['serving a client abroad', 'US', 'SERVICES'],
  ])('%s: not subject to the tax, and nothing to print', (_where, buyer, supplyType) => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'CH', taxScheme: 'FRANCHISE_BASE' },
      buyer: { countryCode: buyer },
      data: dataWithLines(lines.map((line) => ({ ...line, supplyType }))),
    });

    const [line] = result.data.lines as Record<string, unknown>[];
    expect(line).toMatchObject({
      vatRate: '0',
      __crossBorderCategory: 'O',
      __crossBorderExemptionReason: 'VATEX-EU-O',
    });
    expect(result.data.__crossBorderMentions).toEqual([]);
  });
});

describe('resolveInvoiceCrossBorderTax: a territory inside the seller country tax area', () => {
  const data = () => dataWithLines([{ description: 'x', quantity: 1, unitPrice: 100, vatRate: '8.1' }]);

  it('CH to LI is a domestic sale: the typed rate stays and no export is mentioned', () => {
    const input = data();
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'CH' },
      buyer: { countryCode: 'LI' },
      data: input,
    });

    expect(result.crossBorder).toBe(false);
    expect(result.data).toBe(input);
  });

  it('a seller whose country declares no territory still exports to LI', () => {
    const result = resolveInvoiceCrossBorderTax({
      seller: { countryCode: 'FR' },
      buyer: { countryCode: 'LI' },
      data: data(),
    });

    expect(result.crossBorder).toBe(true);
  });
});
