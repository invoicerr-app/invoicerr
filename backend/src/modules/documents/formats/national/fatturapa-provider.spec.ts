/**
 * fatturapa-provider.ts — same discipline as `fa3-provider.spec.ts`:
 * proves the REAL vendored `Schema_VFPR12.xsd` judges what this provider emits, that an amount
 * TRACES from the document's own data through `compute-totals.ts` to a specific XML field (never
 * recomputed here), and that the gate actually enforces something (a mandatory field removed makes
 * the SAME schema reject it) — plus the CodiceDestinatario/PECDestinatario routing REPRISED from
 * `fattura-pa.spec.ts` at the reference.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { create } from 'xmlbuilder2';

import { ALL_COUNTRY_IDENTIFIER_FILES } from '@/modules/documents/country-identifiers/data/all';

import { buildInvoiceDescriptor } from '../../descriptors/invoice.descriptor';
import { einvoiceCodesFor } from '../../einvoice-codes/registry';
import { DocumentTypeDescriptor } from '../../descriptors/types';
import { resolveInvoiceCrossBorderTax } from '../../tax/resolve-invoice-tax';
import { TaxScheme } from '../../tax/types';
import { DocumentFormatParty } from '../format-provider';
import { validateXsd } from '../vendored/validate-xsd';
import { fatturapaFormatProvider } from './fatturapa-provider';
import { nationalFormatCountry } from './format-country';

const descriptor: DocumentTypeDescriptor = buildInvoiceDescriptor();

const SELLER: DocumentFormatParty = {
  name: 'Rossi SRL',
  address: 'Via Roma 10',
  city: 'Milano',
  postalCode: '20100',
  country: 'Italy',
  partyIdentifiers: [
    { scheme: 'VAT', value: 'IT12345678901' },
    { scheme: 'LEGAL_ID', value: 'MI1234567' },
  ],
};

const BUYER: DocumentFormatParty = {
  name: 'Bianchi SpA',
  address: 'Corso Italia 20',
  city: 'Roma',
  postalCode: '00100',
  country: 'Italy',
  partyIdentifiers: [{ scheme: 'VAT', value: 'IT98765432109' }],
};

/**
 * Hand-computed fixture:
 *  - Line 1: 1 × 1000.00 € @ 22% VAT, no discount → net 1000.00; VAT 220.00.
 *  - Line 2: 2 × 50.00 € @ 10% VAT, 20% discount → net AFTER discount 80.00 (100 × 0.80); VAT 8.00
 *    (10% of 80).
 *  - Document total: net 1080.00; VAT 228.00; gross 1308.00.
 */
const VALID_DATA = {
  client: 'client-1',
  issueDate: '2026-09-15',
  dueDate: '2026-10-15',
  currency: 'EUR',
  lines: [
    { description: 'Consulenza strategica', quantity: 1, unit: 'unit', unitPrice: 1000, vatRate: '22' },
    {
      description: 'Assistenza tecnica',
      quantity: 2,
      unit: 'ora',
      unitPrice: 50,
      vatRate: '10',
      discountPercent: 20,
    },
  ],
};

function extractTag(xml: string, tag: string): string | undefined {
  const m = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m?.[1];
}

function flatten(xml: string): string {
  return xml.replace(/>\s+</g, '><');
}

function document(data: unknown, displayNumber = 'FT-2026-0001') {
  return { id: 'doc-1', data, displayNumber, status: 'sending' };
}

const REGISTERED_SRL = {
  registerOfficeProvince: 'MI',
  registerNumber: '01234567890',
  shareCapital: { amount: '10000', currency: 'EUR' },
  liquidationStatus: 'LN',
};

function registeredSeller(legalForm: string, values: Record<string, unknown>): DocumentFormatParty {
  return { ...SELLER, companyLaw: { legalForm, values } };
}

describe('fatturapa-provider — FatturaPA gated by the REAL vendored Schema_VFPR12.xsd', () => {
  it('declares itself correctly for the format registry / download-xml param', () => {
    expect(fatturapaFormatProvider.id).toBe('fatturapa');
    expect(fatturapaFormatProvider.mime).toBe('application/xml');
  });

  it('a VALID document: passes the real XSD, and computed amounts (discount applied) reach the right fields', async () => {
    const result = await fatturapaFormatProvider.build(descriptor, document(VALID_DATA), SELLER, BUYER);

    expect(result.validation.valid).toBe(true);
    expect(result.validation.errors).toEqual([]);

    const xml = flatten(new TextDecoder().decode(result.bytes));

    expect(xml).toContain('<Descrizione>Consulenza strategica</Descrizione>');
    // DatiRiepilogo, grouped by rate — from totals.vatBreakdown, never recomputed.
    expect(xml).toContain(
      '<AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>1000.00</ImponibileImporto><Imposta>220.00</Imposta>',
    );
    // Line 2's discount (20%) is applied BEFORE this provider ever sees the number: sticker
    // 2×50.00=100.00, discounted net is 80.00, so the 10% bucket sees 80.00/8.00, never 100.00/10.00.
    expect(xml).toContain(
      '<AliquotaIVA>10.00</AliquotaIVA><ImponibileImporto>80.00</ImponibileImporto><Imposta>8.00</Imposta>',
    );
    expect(extractTag(xml, 'ImportoTotaleDocumento')).toBe('1308.00');
  });

  it('carries the seller company-law facts in IscrizioneREA when they are declared', async () => {
    const seller = registeredSeller('IT_SRL', { ...REGISTERED_SRL, registerOffice: 'Milano' });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(true);
    expect(xml).toContain(
      '<IscrizioneREA><Ufficio>MI</Ufficio><NumeroREA>01234567890</NumeroREA>' +
        '<CapitaleSociale>10000.00</CapitaleSociale><SocioUnico>SM</SocioUnico>' +
        '<StatoLiquidazione>LN</StatoLiquidazione></IscrizioneREA>',
    );
  });

  it('marks a single-member capital company SU', async () => {
    const seller = registeredSeller('IT_SRL_SOCIO_UNICO', { ...REGISTERED_SRL, liquidationStatus: 'LS' });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(true);
    expect(xml).toContain('<SocioUnico>SU</SocioUnico><StatoLiquidazione>LS</StatoLiquidazione>');
  });

  it('omits IscrizioneREA rather than asserting a liquidation status it was not given', async () => {
    const seller = registeredSeller('IT_SRL', {
      registerOfficeProvince: 'MI',
      registerNumber: '01234567890',
      shareCapital: { amount: '10000', currency: 'EUR' },
    });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(true);
    expect(xml).not.toContain('<IscrizioneREA>');
  });

  it('omits IscrizioneREA rather than inventing a province it was not given', async () => {
    const seller = registeredSeller('IT_SRL', {
      registerNumber: '01234567890',
      shareCapital: { amount: '10000', currency: 'EUR' },
      liquidationStatus: 'LN',
    });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(true);
    expect(xml).not.toContain('<IscrizioneREA>');
  });

  it('refuses the export on a declared province the block cannot carry, rather than dropping IscrizioneREA silently', async () => {
    const seller = registeredSeller('IT_SRL', { ...REGISTERED_SRL, registerOfficeProvince: 'Milano' });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(false);
    expect(result.validation.errors.join(' ')).toContain('registerOfficeProvince');
    expect(xml).not.toContain('<IscrizioneREA>');
  });

  it('refuses the export on a register number longer than the block can carry, rather than dropping IscrizioneREA silently', async () => {
    const seller = registeredSeller('IT_SRL', {
      ...REGISTERED_SRL,
      registerNumber: '012345678901234567890',
    });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(false);
    expect(result.validation.errors.join(' ')).toContain('registerNumber');
    expect(xml).not.toContain('<IscrizioneREA>');
  });

  it('refuses the export on a liquidation status that is neither LN nor LS, rather than dropping IscrizioneREA silently', async () => {
    const seller = registeredSeller('IT_SRL', { ...REGISTERED_SRL, liquidationStatus: 'XX' });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(false);
    expect(result.validation.errors.join(' ')).toContain('liquidationStatus');
    expect(xml).not.toContain('<IscrizioneREA>');
  });

  it('carries IscrizioneREA for a ditta individuale, whose register entry art. 2250 does not print', async () => {
    const seller = registeredSeller('IT_DITTA_INDIVIDUALE', {
      registerOfficeProvince: 'MI',
      registerNumber: '01234567890',
      liquidationStatus: 'LN',
    });

    const { result, xml } = await buildSent(VALID_DATA, seller, BUYER);

    expect(result.validation.valid).toBe(true);
    expect(xml).toContain(
      '<IscrizioneREA><Ufficio>MI</Ufficio><NumeroREA>01234567890</NumeroREA>' +
        '<StatoLiquidazione>LN</StatoLiquidazione></IscrizioneREA>',
    );
  });

  it('1. valid 7-char IT_SDI code wins → CodiceDestinatario = that code, no PECDestinatario', async () => {
    const buyer: DocumentFormatParty = {
      ...BUYER,
      partyIdentifiers: [...BUYER.partyIdentifiers, { scheme: 'IT_SDI', value: 'abc123x' }],
    };
    const { xml } = await buildSent(VALID_DATA, SELLER, buyer);
    expect(extractTag(xml, 'CodiceDestinatario')).toBe('ABC123X');
    expect(xml).not.toContain('PECDestinatario');
  });

  it('2. no IT_SDI but a PEC on file → CodiceDestinatario = 0000000 + PECDestinatario emitted, and the whole document is still XSD-valid', async () => {
    const buyer: DocumentFormatParty = {
      ...BUYER,
      partyIdentifiers: [
        { scheme: 'VAT', value: 'IT98765432109' },
        { scheme: 'PEC', value: 'bianchi@pec.it' },
      ],
    };
    const { result, xml } = await buildSent(VALID_DATA, SELLER, buyer);
    expect(extractTag(xml, 'CodiceDestinatario')).toBe('0000000');
    expect(extractTag(xml, 'PECDestinatario')).toBe('bianchi@pec.it');
    expect(result.validation.valid).toBe(true);
  });

  // ── FPA12 (government recipient) — the two named gaps `3cb39f91` left open, closed here ──
  // See fatturapa-provider.ts's own header ("FPA12 vs FPR12") for the discriminant chosen (a valid
  // 6-char `IT_PA_CODE` party identifier, never `Client.kind`) and the XSD verification.
  it('PA: a valid 6-char IT_PA_CODE on the client wins outright → FPA12 (versione + FormatoTrasmissione), CodiceDestinatario = that code, judged by the SAME real XSD', async () => {
    const buyer: DocumentFormatParty = {
      ...BUYER,
      partyIdentifiers: [...BUYER.partyIdentifiers, { scheme: 'IT_PA_CODE', value: 'abc123' }],
    };
    const { result, xml } = await buildSent(VALID_DATA, SELLER, buyer);

    expect(xml).toMatch(/versione="FPA12"/);
    expect(extractTag(xml, 'FormatoTrasmissione')).toBe('FPA12');
    // Uppercased, same convention the existing IT_SDI test already proves for the B2B branch.
    expect(extractTag(xml, 'CodiceDestinatario')).toBe('ABC123');
    expect(xml).not.toContain('PECDestinatario');

    // The REAL vendored XSD — the SAME `Schema_VFPR12.xsd` used for every FPR12 case above (see this
    // provider's own header: it judges BOTH transmission formats, confirmed directly against the two
    // schemas fatturapa.gov.it itself publishes today for its 1.2.3 revision). Never asserted against
    // a B2B-only schema that would wrongly reject this.
    expect(result.validation.valid).toBe(true);
    expect(result.validation.errors).toEqual([]);
  });

  it('PA code wins outright even when a 7-char IT_SDI is ALSO on file — a client is never routed as both PA and B2B at once', async () => {
    const buyer: DocumentFormatParty = {
      ...BUYER,
      partyIdentifiers: [
        ...BUYER.partyIdentifiers,
        { scheme: 'IT_SDI', value: 'abc123x' },
        { scheme: 'IT_PA_CODE', value: 'UFE0A1' },
      ],
    };
    const { result, xml } = await buildSent(VALID_DATA, SELLER, buyer);
    expect(extractTag(xml, 'FormatoTrasmissione')).toBe('FPA12');
    expect(extractTag(xml, 'CodiceDestinatario')).toBe('UFE0A1');
    expect(result.validation.valid).toBe(true);
  });

  it('an IT_PA_CODE that is NOT exactly 6 characters never fires the PA branch: falls through to the ordinary B2B routing, FPR12 unchanged', async () => {
    const buyer: DocumentFormatParty = {
      ...BUYER,
      partyIdentifiers: [...BUYER.partyIdentifiers, { scheme: 'IT_PA_CODE', value: 'TOOLONG7' }],
    };
    const { xml } = await buildSent(VALID_DATA, SELLER, buyer);
    expect(extractTag(xml, 'FormatoTrasmissione')).toBe('FPR12');
    expect(extractTag(xml, 'CodiceDestinatario')).toBe('0000000');
  });

  it('MUTATION-STYLE PROOF: stripping a mandatory field (Data, the document date) from an otherwise-valid document makes the SAME schema reject it', async () => {
    const result = await fatturapaFormatProvider.build(descriptor, document(VALID_DATA), SELLER, BUYER);
    expect(result.validation.valid).toBe(true);
    const validXml = new TextDecoder().decode(result.bytes);

    const mutatedXml = validXml.replace(/<Data>[^<]*<\/Data>/, '');
    expect(mutatedXml).not.toBe(validXml);

    const directResult = await validateXsd(mutatedXml, 'it/Schema_VFPR12.xsd');
    expect(directResult.valid).toBe(false);
    expect(directResult.errors.length).toBeGreaterThan(0);
    expect(directResult.errors.join(' ')).toMatch(/Data/);
  });

  // REGRESSION — Peppol BIS rule R002: `peppol-post-process.ts#mergePeppolNotesInObject` is wired ONLY into
  // `peppol-bis-provider.ts` (see that file's own header). This provider never calls
  // `build-semantic-invoice.ts`/`shared-build.ts` at all — it has no `cbc:Note`/mentions concept
  // whatsoever (`@digitalia/fatturapa`'s own FatturaPA XML has no equivalent field this codebase
  // fills) — so a French seller carrying the three C. com. mentions (`countries/data/fr.json (section "mentions")`) that
  // the Peppol fix exists for builds here EXACTLY as before: unaffected, because there was never
  // anything for the fix to touch on this path.
  it('a French seller (the same one Peppol BIS now merges notes for) still builds a valid FatturaPA document — untouched, this provider has no note mechanism at all', async () => {
    const frenchSeller: DocumentFormatParty = {
      name: 'Dupont Consulting SARL',
      address: '12 Rue de la Paix',
      city: 'Paris',
      postalCode: '75002',
      country: 'France',
      email: 'contact@dupont-consulting.example',
      partyIdentifiers: [
        { scheme: 'VAT', value: 'FR12345678901' },
        { scheme: 'LEGAL_ID', value: '12345678900017' },
      ],
    };
    const result = await fatturapaFormatProvider.build(descriptor, document(VALID_DATA), frenchSeller, BUYER);
    expect(result.validation.valid).toBe(true);
    expect(result.validation.errors).toEqual([]);

    // No note/mention artifact of any kind leaked in — this format simply does not carry BG-1.
    const xml = new TextDecoder().decode(result.bytes);
    expect(xml).not.toContain('PMT');
    expect(xml).not.toContain('frais de recouvrement');
  });

  // SECURITY — `@digitalia/fatturapa@1.3.1` pins `fast-xml-parser@3.21.1` (`npm ls fast-xml-parser`
  // shows exactly this one path in the tree; `npm audit` reports it `fixAvailable: false` for that
  // reason — no version bump of ours removes it). Its advisory, "XMLBuilder: XML Comment and CDATA
  // Injection via Unescaped Delimiters" (GHSA-gh4j-gqv2-49f6), is real here: verified directly
  // against the vendored copy, `fast-xml-parser@3.21.1`'s builder escapes NOTHING in a string it is
  // given (no default `tagValueProcessor`, and `@digitalia/fatturapa`'s own `parserOptions` never
  // sets one). `fatturapa-xml-guard.ts#escapeXmlTree` closes this at the one call site that matters
  // — see that file's own header and `fatturapa-provider.ts`'s call to it.
  describe('SECURITY — free text carrying XML comment/CDATA delimiters', () => {
    it('still builds a document that is well-formed XML AND whose ORIGINAL text is recoverable, unmangled', async () => {
      // The delimiter class the advisory concerns (`<!-- -->`, `]]>`), plus the other XML
      // metacharacters (`&`, `"`) — none of this is a working exploit, just the character classes
      // `escapeXmlText` neutralises. See this file's own header comment for the advisory reference.
      const description = 'Contratto rif. <!-- v2 --> nota "finale" A&B ]]> validità 2024 --> 2025';
      const data = { ...VALID_DATA, lines: [{ ...VALID_DATA.lines[0], description }] };

      const result = await fatturapaFormatProvider.build(descriptor, document(data), SELLER, BUYER);

      // 1. The REAL vendored XSD, judged via xmllint-wasm (real libxml2, not a regex) — this is the
      //    same gate every other test in this file relies on, and it necessarily parses the XML
      //    before it can validate it, so a syntax error here would already fail this assertion.
      expect(result.validation.valid).toBe(true);
      expect(result.validation.errors).toEqual([]);

      // 2. A SECOND, independent XML engine — `xmlbuilder2`, the library every OTHER format
      //    provider in this codebase (CII/UBL/Factur-X/XRechnung/Peppol BIS via `@e-invoice-eu/core`,
      //    and FA3 directly) already depends on, and which never ran `escapeXmlText`'s own code —
      //    parses the built document into a real DOM. Its `textContent` decodes XML entities back,
      //    proving the human (or SdI) reading this invoice sees the EXACT original description, not
      //    a truncated or re-escaped one.
      const xml = new TextDecoder().decode(result.bytes);
      // `.node` is typed as the generic DOM `Node` by xmlbuilder2; it is actually a `Document` here.
      const dom = create(xml).node as unknown as Document;
      const descrizioneEl = dom.getElementsByTagName('Descrizione')[0];
      expect(descrizioneEl.textContent).toBe(description);
    });

    it('an ORDINARY description (no XML metacharacters) still produces the SAME output the provider always has', async () => {
      // No new escaping fires on text that never contained `&`, `<`, `>`, `"` or `'` — this is the
      // SAME assertion the very first test in this file already makes; repeated here, next to the
      // security test above, to make the "costs nothing on the normal path" property explicit.
      const result = await fatturapaFormatProvider.build(descriptor, document(VALID_DATA), SELLER, BUYER);
      const xml = new TextDecoder().decode(result.bytes);
      expect(xml).toContain('<Descrizione>Consulenza strategica</Descrizione>');
    });
  });

  // ── The routing is only as good as the data it is given ────────────────────────────────────────
  // The routing below has always been correct: the tests above prove `IT_SDI`/`PEC`/`IT_PA_CODE` are
  // read and routed properly once present on a `DocumentFormatParty`. What was missing sat one layer
  // up. `client-upsert.tsx` renders ONE `<Input>` per scheme `countries/data/it.json (section "identifiers")`
  // declares for the party's country, and that file long declared only `VAT`/`LEGAL_ID` — so no
  // screen could ever put an `IT_SDI` (or `IT_PA_CODE`, or `PEC`) on a real client record, and a
  // genuinely domestic Italian B2B client fell through EVERY branch to the last one:
  // `CodiceDestinatario: 'XXXXXXX'`, the placeholder this same specification reserves for "soggetti
  // non residenti, non stabiliti, non identificati in Italia" (quoted in full in this provider's own
  // header). A domestic recipient was announced to SdI as a foreign one.
  //
  // Both halves are pinned here, because either alone would let it regress: the catalog declares the
  // schemes (without which the form cannot collect them), and a collected value still routes.
  describe('Italian recipient codes are declared by the catalog, and route once collected', () => {
    it('countries/data/it.json (section "identifiers") declares IT_SDI, IT_PA_CODE and PEC — without which client-upsert.tsx renders no field for them at all', () => {
      const itFile = ALL_COUNTRY_IDENTIFIER_FILES.find((f) => f.countryCode === 'IT');
      expect(itFile).toBeDefined();
      const schemes = (itFile?.schemes ?? []).map((s) => s.scheme);
      expect(schemes).toContain('IT_SDI');
      expect(schemes).toContain('IT_PA_CODE');
      expect(schemes).toContain('PEC');
    });

    it('a domestic Italian B2B client carrying the now-collectable IT_SDI identifier produces FormatoTrasmissione = FPR12 and that code as CodiceDestinatario — NEVER XXXXXXX (the foreign-recipient placeholder)', async () => {
      const domesticBuyer: DocumentFormatParty = {
        ...BUYER,
        country: 'Italy',
        partyIdentifiers: [
          { scheme: 'VAT', value: 'IT98765432109' },
          { scheme: 'IT_SDI', value: 'ABCDEFG' },
        ],
      };
      const result = await fatturapaFormatProvider.build(
        descriptor,
        document(VALID_DATA),
        SELLER,
        domesticBuyer,
      );
      const xml = new TextDecoder().decode(result.bytes);

      expect(extractTag(xml, 'FormatoTrasmissione')).toBe('FPR12');
      expect(extractTag(xml, 'CodiceDestinatario')).toBe('ABCDEFG');
      expect(extractTag(xml, 'CodiceDestinatario')).not.toBe('XXXXXXX');
      expect(result.validation.valid).toBe(true);
    });
  });
});

describe('fatturapa-provider - currency fallback', () => {
  it('a document with no currency builds the same file as one in EUR, for an Italian seller', async () => {
    const { currency, ...withoutCurrency } = VALID_DATA;
    const withCurrency = await fatturapaFormatProvider.build(descriptor, document(VALID_DATA), SELLER, BUYER);
    const withFallback = await fatturapaFormatProvider.build(
      descriptor,
      document(withoutCurrency),
      SELLER,
      BUYER,
    );

    const xml = new TextDecoder().decode(withFallback.bytes);
    expect(currency).toBe('EUR');
    expect(extractTag(flatten(xml), 'Divisa')).toBe('EUR');
    expect(xml).toBe(new TextDecoder().decode(withCurrency.bytes));
  });
});

const FORMAT_COUNTRY = nationalFormatCountry(fatturapaFormatProvider.id);

// The SdI controls the XSD cannot express, as the SdI technical specifications 1.9.1 word them:
// 00445 refuses the generic N2, N3 and N6 Natura codes, 00313 accepts XXXXXXX only for a recipient
// with an IdFiscaleIVA whose IdPaese is not IT, 00444 refuses a line Natura with no DatiRiepilogo of
// its own.
function sdiRejections(xml: string): string[] {
  const rejections: string[] = [];
  const naturas = [...xml.matchAll(/<Natura>([^<]*)<\/Natura>/g)].map((m) => m[1]);
  if (naturas.some((code) => ['N2', 'N3', 'N6'].includes(code))) rejections.push('00445');
  const naturasIn = (block: string) =>
    [...xml.matchAll(new RegExp(`<${block}>[\\s\\S]*?</${block}>`, 'g'))]
      .map((m) => m[0].match(/<Natura>([^<]*)<\/Natura>/)?.[1])
      .filter((code): code is string => !!code);
  const summarised = new Set(naturasIn('DatiRiepilogo'));
  if (naturasIn('DettaglioLinee').some((code) => !summarised.has(code))) rejections.push('00444');
  const recipient = xml.match(/<CessionarioCommittente>([\s\S]*?)<\/CessionarioCommittente>/)?.[1] ?? '';
  const recipientCountry = recipient.match(/<IdFiscaleIVA><IdPaese>([^<]*)<\/IdPaese>/)?.[1];
  if (
    extractTag(xml, 'CodiceDestinatario') === 'XXXXXXX' &&
    (!recipientCountry || recipientCountry === FORMAT_COUNTRY)
  ) {
    rejections.push('00313');
  }
  return rejections;
}

const ITALIAN_BUYER_NO_CHANNEL: DocumentFormatParty = {
  ...BUYER,
  partyIdentifiers: [{ scheme: 'VAT', value: 'IT98765432109' }],
};

function lineAt(vatRate: string, supplyType?: 'GOODS' | 'SERVICES') {
  return { description: 'Prestazione', quantity: 1, unit: 'unit', unitPrice: 500, vatRate, supplyType };
}

// The data as the send path hands it to the builder: resolved by the tax engine first.
function sentData(
  line: Record<string, unknown>,
  seller: { taxScheme?: TaxScheme },
  buyer: { country: string; vat?: string },
) {
  return resolveInvoiceCrossBorderTax({
    seller: { country: 'Italy', taxScheme: seller.taxScheme },
    buyer: { country: buyer.country },
    buyerVat: buyer.vat ? { value: buyer.vat, validationStatus: 'VALID' } : undefined,
    data: { client: 'client-1', issueDate: '2026-10-24', currency: 'EUR', lines: [line] },
  }).data;
}

async function buildSent(
  data: Record<string, unknown>,
  seller: DocumentFormatParty,
  buyer: DocumentFormatParty,
) {
  const result = await fatturapaFormatProvider.build(descriptor, document(data), seller, buyer);
  return { result, xml: flatten(new TextDecoder().decode(result.bytes)) };
}

describe('fatturapa-provider - accepted by the SdI, not only by the XSD', () => {
  const FORFETTARIO: DocumentFormatParty = { ...SELLER, taxScheme: 'FRANCHISE_BASE' };
  const GERMAN_BUSINESS: DocumentFormatParty = {
    ...BUYER,
    name: 'Schmidt GmbH',
    country: 'Germany',
    partyIdentifiers: [{ scheme: 'VAT', value: 'DE136695976' }],
  };
  const US_BUSINESS: DocumentFormatParty = {
    ...BUYER,
    name: 'Smith Inc',
    country: 'United States',
    partyIdentifiers: [{ scheme: 'VAT', value: 'US123456789' }],
  };
  const ITALIAN_BUYER_WITH_CODE: DocumentFormatParty = {
    ...BUYER,
    partyIdentifiers: [...BUYER.partyIdentifiers, { scheme: 'IT_SDI', value: 'ABCDEFG' }],
  };

  describe('Natura is a detailed code declared in the country data, with its legal reference', () => {
    async function expectNatura(
      data: Record<string, unknown>,
      seller: DocumentFormatParty,
      buyer: DocumentFormatParty,
      natura: string,
      reference: string,
    ) {
      const { result, xml } = await buildSent(data, seller, buyer);

      expect(result.validation.errors).toEqual([]);
      expect(result.validation.valid).toBe(true);
      expect(sdiRejections(xml)).toEqual([]);
      expect(xml).toMatch(
        new RegExp(
          `<AliquotaIVA>0\\.00</AliquotaIVA><Natura>${natura.replace('.', '\\.')}</Natura>(<AltriDatiGestionali>.*?</AltriDatiGestionali>)?</DettaglioLinee>`,
        ),
      );
      expect(xml).toContain(
        `<AliquotaIVA>0.00</AliquotaIVA><Natura>${natura}</Natura><ImponibileImporto>500.00</ImponibileImporto>`,
      );
      expect(extractTag(xml, 'RiferimentoNormativo')).toBe(reference);
    }

    it.each([
      ['2026-12-31', 'Non imponibile art. 41 DL 331/93'],
      ['2027-01-01', 'Non imponibile art. 39 D.Lgs. 10/2026'],
    ])('cites the text in force on the invoice date, %s', async (issueDate, reference) => {
      const data = sentData(lineAt('it-standard', 'GOODS'), {}, { country: 'Germany', vat: 'DE136695976' });
      await expectNatura({ ...data, issueDate }, SELLER, GERMAN_BUSINESS, 'N3.2', reference);
    });

    it('a forfettario line is N2.2', async () => {
      const data = sentData(lineAt('it-standard'), { taxScheme: 'FRANCHISE_BASE' }, { country: 'Italy' });
      await expectNatura(
        data,
        FORFETTARIO,
        ITALIAN_BUYER_WITH_CODE,
        'N2.2',
        'Regime forfettario art. 1 c. 54-89 L. 190/2014',
      );
    });

    it('it-esente is N4', async () => {
      const data = sentData(lineAt('it-esente'), {}, { country: 'Italy' });
      await expectNatura(data, SELLER, ITALIAN_BUYER_WITH_CODE, 'N4', 'Esente art. 10 DPR 633/72');
    });

    it('it-non-imponibile is N3.1, never the generic N3', async () => {
      const data = sentData(lineAt('it-non-imponibile'), {}, { country: 'Italy' });
      await expectNatura(data, SELLER, ITALIAN_BUYER_WITH_CODE, 'N3.1', 'Non imponibile art. 8 DPR 633/72');
    });

    it('a service to an EU business (reverse charge) is N2.1, never N6', async () => {
      const data = sentData(
        lineAt('it-standard', 'SERVICES'),
        {},
        { country: 'Germany', vat: 'DE136695976' },
      );
      await expectNatura(
        data,
        SELLER,
        GERMAN_BUSINESS,
        'N2.1',
        'Non soggette artt. da 7 a 7-septies DPR 633/72',
      );
    });

    it('a service to a buyer outside the EU is N2.1', async () => {
      const data = sentData(
        lineAt('it-standard', 'SERVICES'),
        {},
        { country: 'United States', vat: 'US123456789' },
      );
      await expectNatura(data, SELLER, US_BUSINESS, 'N2.1', 'Non soggette artt. da 7 a 7-septies DPR 633/72');
    });

    it('goods to an EU business (intra-Community supply) are N3.2', async () => {
      const data = sentData(lineAt('it-standard', 'GOODS'), {}, { country: 'Germany', vat: 'DE136695976' });
      await expectNatura(data, SELLER, GERMAN_BUSINESS, 'N3.2', 'Non imponibile art. 41 DL 331/93');
    });

    it('goods to a buyer outside the EU (export) are N3.1', async () => {
      const data = sentData(
        lineAt('it-standard', 'GOODS'),
        {},
        { country: 'United States', vat: 'US123456789' },
      );
      await expectNatura(data, SELLER, US_BUSINESS, 'N3.1', 'Non imponibile art. 8 DPR 633/72');
    });

    it('an untaxed line no declared code matches is refused, never sent with a guessed Natura', async () => {
      const data = sentData(lineAt('0'), {}, { country: 'Italy' });
      const { result, xml } = await buildSent(data, SELLER, ITALIAN_BUYER_WITH_CODE);

      expect(result.validation.valid).toBe(false);
      expect(result.validation.errors).toEqual([
        'Line 1 carries no VAT and no Natura code is declared for it: pick a VAT exemption rate from ' +
          'the list, or check the company VAT exemption setting.',
      ]);
      expect(xml).not.toContain('<Natura>');
    });

    it('every declared code is one the official schema accepts and none is a generic code the SdI refuses', async () => {
      const xsd = readFileSync(join(__dirname, '../vendored/it/Schema_VFPR12.xsd'), 'utf-8');
      const naturaType = xsd.match(/<xs:simpleType name="NaturaType">([\s\S]*?)<\/xs:simpleType>/)?.[1] ?? '';
      const accepted = [...naturaType.matchAll(/<xs:enumeration value="([^"]+)"/g)].map((m) => m[1]);
      const declared = einvoiceCodesFor(FORMAT_COUNTRY).exemptionCodes.map((fact) => fact.code);

      expect(accepted).toContain('N2.2');
      expect(declared.filter((code) => !accepted.includes(code))).toEqual([]);
      expect(declared.filter((code) => ['N2', 'N3', 'N6'].includes(code))).toEqual([]);
    });
  });

  describe('CodiceDestinatario when the buyer has neither an SdI code nor a PEC address', () => {
    it('an Italian buyer gets 0000000 and no PECDestinatario, so the SdI files it in their reserved area', async () => {
      const { result, xml } = await buildSent(VALID_DATA, SELLER, ITALIAN_BUYER_NO_CHANNEL);

      expect(extractTag(xml, 'CodiceDestinatario')).toBe('0000000');
      expect(xml).not.toContain('PECDestinatario');
      expect(sdiRejections(xml)).toEqual([]);
      expect(result.validation.errors).toEqual([]);
    });

    it('a buyer established abroad gets XXXXXXX, with its own country as IdPaese', async () => {
      const data = sentData(
        lineAt('it-standard', 'SERVICES'),
        {},
        { country: 'Germany', vat: 'DE136695976' },
      );
      const { result, xml } = await buildSent(data, SELLER, GERMAN_BUSINESS);

      expect(extractTag(xml, 'CodiceDestinatario')).toBe('XXXXXXX');
      expect(xml).toContain('<CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>DE</IdPaese>');
      expect(sdiRejections(xml)).toEqual([]);
      expect(result.validation.errors).toEqual([]);
    });

    it('reads the stored ISO countryCode before the free-text country, for the seller and the buyer', async () => {
      // Neither "Italia" nor "Deutschland" is in the name-to-ISO table: only the stored countryCode
      // can route them. Before this, a German buyer was announced to the SdI as an Italian one.
      const seller: DocumentFormatParty = { ...SELLER, country: 'Italia', countryCode: 'IT' };
      const buyer: DocumentFormatParty = { ...GERMAN_BUSINESS, country: 'Deutschland', countryCode: 'DE' };

      const { result, xml } = await buildSent(VALID_DATA, seller, buyer);

      expect(result.validation.valid).toBe(true);
      expect(result.validation.errors).toEqual([]);
      expect(extractTag(xml, 'CodiceDestinatario')).toBe('XXXXXXX');
      expect(xml).toContain('<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese>');
      expect(xml).toContain('<CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>DE</IdPaese>');
      expect(xml).toContain(
        '<CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>DE</IdPaese><IdCodice>136695976</IdCodice></IdFiscaleIVA><Anagrafica><Denominazione>Schmidt GmbH</Denominazione></Anagrafica></DatiAnagrafici><Sede><Indirizzo>Corso Italia 20</Indirizzo><CAP>00100</CAP><Comune>Roma</Comune><Nazione>DE</Nazione>',
      );
      expect(sdiRejections(xml)).toEqual([]);
    });
  });

  describe('a mixed untaxed invoice gets one DatiRiepilogo per Natura', () => {
    it('an exempt line and a non-taxable line at 0% are summarised apart, each with its own reference', async () => {
      const data = {
        client: 'client-1',
        issueDate: '2026-10-24',
        currency: 'EUR',
        lines: [
          {
            description: 'Prestazione esente',
            quantity: 1,
            unit: 'unit',
            unitPrice: 300,
            vatRate: 'it-esente',
          },
          {
            description: 'Cessione non imponibile',
            quantity: 1,
            unit: 'unit',
            unitPrice: 200,
            vatRate: 'it-non-imponibile',
          },
          {
            description: 'Seconda prestazione esente',
            quantity: 1,
            unit: 'unit',
            unitPrice: 50,
            vatRate: 'it-esente',
          },
        ],
      };

      const { result, xml } = await buildSent(data, SELLER, ITALIAN_BUYER_WITH_CODE);

      expect(result.validation.errors).toEqual([]);
      expect(sdiRejections(xml)).toEqual([]);
      expect(xml).toContain(
        '<DatiRiepilogo><AliquotaIVA>0.00</AliquotaIVA><Natura>N4</Natura><ImponibileImporto>350.00</ImponibileImporto>' +
          '<Imposta>0.00</Imposta><EsigibilitaIVA>I</EsigibilitaIVA><RiferimentoNormativo>Esente art. 10 DPR 633/72</RiferimentoNormativo></DatiRiepilogo>',
      );
      expect(xml).toContain(
        '<DatiRiepilogo><AliquotaIVA>0.00</AliquotaIVA><Natura>N3.1</Natura><ImponibileImporto>200.00</ImponibileImporto>' +
          '<Imposta>0.00</Imposta><EsigibilitaIVA>I</EsigibilitaIVA><RiferimentoNormativo>Non imponibile art. 8 DPR 633/72</RiferimentoNormativo></DatiRiepilogo>',
      );
      expect(xml.match(/<DatiRiepilogo>/g)).toHaveLength(2);
      expect(extractTag(xml, 'ImportoTotaleDocumento')).toBe('550.00');
    });
  });

  describe('IdCodice carries the number without its country prefix', () => {
    it('strips IT from the seller and DE from the buyer, and spaces from either', async () => {
      const seller: DocumentFormatParty = {
        ...SELLER,
        partyIdentifiers: [{ scheme: 'VAT', value: 'it 1234 5678 901' }],
      };
      const data = sentData(
        lineAt('it-standard', 'SERVICES'),
        {},
        { country: 'Germany', vat: 'DE136695976' },
      );

      const { result, xml } = await buildSent(data, seller, GERMAN_BUSINESS);

      expect(result.validation.errors).toEqual([]);
      expect(xml).toContain(
        '<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>12345678901</IdCodice>',
      );
      expect(xml).toContain('<IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>12345678901</IdCodice>');
      expect(xml).toContain(
        '<CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>DE</IdPaese><IdCodice>136695976</IdCodice>',
      );
    });

    it('strips the VAT prefix a country uses when it differs from its ISO code (EL for Greece)', async () => {
      const greekBusiness: DocumentFormatParty = {
        ...BUYER,
        name: 'Papadopoulos AE',
        country: 'Greece',
        partyIdentifiers: [{ scheme: 'VAT', value: 'EL094259216' }],
      };
      const data = sentData(lineAt('it-standard', 'SERVICES'), {}, { country: 'Greece', vat: 'EL094259216' });

      const { result, xml } = await buildSent(data, SELLER, greekBusiness);

      expect(result.validation.errors).toEqual([]);
      expect(xml).toContain(
        '<CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>GR</IdPaese><IdCodice>094259216</IdCodice>',
      );
    });
  });

  describe('a consumer established abroad', () => {
    const FRENCH_CONSUMER: DocumentFormatParty = {
      ...BUYER,
      name: 'Marie Dupont',
      country: 'France',
      partyIdentifiers: [{ scheme: 'LEGAL_ID', value: '1 23 45 678 901 23' }],
    };

    it('is identified by its own tax identifier in IdFiscaleIVA, so XXXXXXX passes control 00313', async () => {
      const data = sentData(lineAt('it-standard', 'SERVICES'), {}, { country: 'France' });

      const { result, xml } = await buildSent(data, SELLER, FRENCH_CONSUMER);

      expect(result.validation.errors).toEqual([]);
      expect(extractTag(xml, 'CodiceDestinatario')).toBe('XXXXXXX');
      expect(xml).toContain(
        '<CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>FR</IdPaese><IdCodice>1234567890123</IdCodice></IdFiscaleIVA>',
      );
      expect(xml).not.toContain('<CodiceFiscale>');
      expect(sdiRejections(xml)).toEqual([]);
    });

    it('without any identifier is refused, never sent to XXXXXXX with an invented placeholder', async () => {
      const anonymous: DocumentFormatParty = { ...FRENCH_CONSUMER, partyIdentifiers: [] };
      const data = sentData(lineAt('it-standard', 'SERVICES'), {}, { country: 'France' });

      const { result } = await buildSent(data, SELLER, anonymous);

      expect(result.validation.valid).toBe(false);
      expect(result.validation.errors).toEqual([
        'The client is established abroad and has neither a VAT number nor a tax identifier: the SdI ' +
          'rejects an invoice sent to XXXXXXX without the buyer IdFiscaleIVA (error 00313). Add the ' +
          "client's tax identifier from its own country.",
      ]);
    });
  });

  describe('INVCONT on a reverse-charge service to an EU business', () => {
    it('a service to an EU business carries AltriDatiGestionali INVCONT right after its Natura', async () => {
      const data = sentData(
        lineAt('it-standard', 'SERVICES'),
        {},
        { country: 'Germany', vat: 'DE136695976' },
      );

      const { result, xml } = await buildSent(data, SELLER, GERMAN_BUSINESS);

      expect(result.validation.errors).toEqual([]);
      expect(xml).toContain(
        '<Natura>N2.1</Natura><AltriDatiGestionali><TipoDato>INVCONT</TipoDato></AltriDatiGestionali></DettaglioLinee>',
      );
    });

    it('a service to a buyer outside the EU carries no INVCONT', async () => {
      const data = sentData(
        lineAt('it-standard', 'SERVICES'),
        {},
        { country: 'United States', vat: 'US123456789' },
      );

      const { result, xml } = await buildSent(data, SELLER, US_BUSINESS);

      expect(result.validation.errors).toEqual([]);
      expect(xml).toContain('<Natura>N2.1</Natura>');
      expect(xml).not.toContain('INVCONT');
    });

    it('goods to an EU business (N3.2) carry no INVCONT', async () => {
      const data = sentData(lineAt('it-standard', 'GOODS'), {}, { country: 'Germany', vat: 'DE136695976' });

      const { xml } = await buildSent(data, SELLER, GERMAN_BUSINESS);

      expect(xml).not.toContain('INVCONT');
    });
  });

  describe('RegimeFiscale comes from the seller tax scheme', () => {
    it('a seller under the small-business scheme (forfettario) is RF19', async () => {
      const data = sentData(lineAt('it-standard'), { taxScheme: 'FRANCHISE_BASE' }, { country: 'Italy' });
      const { result, xml } = await buildSent(data, FORFETTARIO, ITALIAN_BUYER_NO_CHANNEL);

      expect(extractTag(xml, 'RegimeFiscale')).toBe('RF19');
      expect(result.validation.errors).toEqual([]);
    });

    it('an ordinary seller is RF01', async () => {
      const { result, xml } = await buildSent(VALID_DATA, SELLER, BUYER);

      expect(extractTag(xml, 'RegimeFiscale')).toBe('RF01');
      expect(result.validation.errors).toEqual([]);
    });
  });
});

describe('fatturapa-provider - DatiBollo, the stamp duty declared by the country data (issue #774)', () => {
  const FORFETTARIO: DocumentFormatParty = { ...SELLER, taxScheme: 'FRANCHISE_BASE' };
  const ITALIAN_BUYER: DocumentFormatParty = {
    ...BUYER,
    partyIdentifiers: [...BUYER.partyIdentifiers, { scheme: 'IT_SDI', value: 'ABCDEFG' }],
  };

  /** A single line the tax engine leaves UNTAXED, priced so the non-VAT base is exactly `unitPrice`. */
  function exemptData(unitPrice: number, sellerTaxScheme?: TaxScheme, vatRate = 'it-standard') {
    return sentData(
      { description: 'Prestazione', quantity: 1, unit: 'unit', unitPrice, vatRate },
      { taxScheme: sellerTaxScheme },
      { country: 'Italy' },
    );
  }

  it('a forfettario invoice whose non-VAT base is above the threshold carries DatiBollo', async () => {
    const { result, xml } = await buildSent(exemptData(500, 'FRANCHISE_BASE'), FORFETTARIO, ITALIAN_BUYER);

    expect(result.validation.errors).toEqual([]);
    expect(result.validation.valid).toBe(true);
    // Element order matters: the vendored XSD puts DatiBollo between Numero and ImportoTotaleDocumento.
    expect(xml).toContain(
      '<DatiBollo><BolloVirtuale>SI</BolloVirtuale><ImportoBollo>2.00</ImportoBollo></DatiBollo>',
    );
    expect(extractTag(xml, 'BolloVirtuale')).toBe('SI');
    expect(extractTag(xml, 'ImportoBollo')).toBe('2.00');
  }, 30_000);

  it('at or below 77,47 euro the duty is not due', async () => {
    const atThreshold = await buildSent(exemptData(77.47, 'FRANCHISE_BASE'), FORFETTARIO, ITALIAN_BUYER);
    const below = await buildSent(exemptData(50, 'FRANCHISE_BASE'), FORFETTARIO, ITALIAN_BUYER);

    expect(atThreshold.result.validation.valid).toBe(true);
    expect(atThreshold.xml).not.toContain('<DatiBollo>');
    expect(below.result.validation.valid).toBe(true);
    expect(below.xml).not.toContain('<DatiBollo>');
  }, 30_000);

  it('an ordinary seller owes it too on an exempt invoice above the threshold', async () => {
    const { result, xml } = await buildSent(exemptData(500, undefined, 'it-esente'), SELLER, ITALIAN_BUYER);

    expect(extractTag(xml, 'Natura')).toBe('N4');
    expect(result.validation.valid).toBe(true);
    expect(extractTag(xml, 'ImportoBollo')).toBe('2.00');
  }, 30_000);

  it('a VAT-bearing invoice above the threshold carries no duty', async () => {
    const { result, xml } = await buildSent(VALID_DATA, SELLER, ITALIAN_BUYER);

    expect(result.validation.valid).toBe(true);
    expect(xml).not.toContain('<DatiBollo>');
  }, 30_000);

  it('measures the threshold on the non-VAT part of a MIXED invoice, never on its total', async () => {
    // 1 000,00 taxed at 22% and 50,00 exempt: the total is far above 77,47, the non-VAT part is not.
    const mixed = (exemptPrice: number) => ({
      client: 'client-1',
      issueDate: '2026-10-24',
      currency: 'EUR',
      lines: [
        {
          description: 'Prestazione esente',
          quantity: 1,
          unit: 'unit',
          unitPrice: exemptPrice,
          vatRate: 'it-esente',
        },
        { description: 'Consulenza', quantity: 1, unit: 'unit', unitPrice: 1000, vatRate: '22' },
      ],
    });

    const below = await buildSent(mixed(50), SELLER, ITALIAN_BUYER);
    const above = await buildSent(mixed(100), SELLER, ITALIAN_BUYER);

    expect(below.result.validation.valid).toBe(true);
    expect(below.xml).not.toContain('<DatiBollo>');
    expect(above.result.validation.valid).toBe(true);
    expect(extractTag(above.xml, 'ImportoBollo')).toBe('2.00');
  }, 30_000);

  const GERMAN_BUYER: DocumentFormatParty = {
    ...BUYER,
    country: 'Germany',
    partyIdentifiers: [{ scheme: 'VAT', value: 'DE136695976' }],
  };
  const AMERICAN_BUYER: DocumentFormatParty = {
    ...BUYER,
    country: 'United States',
    partyIdentifiers: [{ scheme: 'VAT', value: 'US123456789' }],
  };

  it.each([
    ['an export of goods', 'N3.1', { country: 'United States', vat: 'US123456789' }, AMERICAN_BUYER],
    ['an intra-Community supply', 'N3.2', { country: 'Germany', vat: 'DE136695976' }, GERMAN_BUYER],
  ])(
    '%s (%s) carries no duty above the threshold (issue #1310)',
    async (_label, natura, client, buyer) => {
      const data = sentData(lineAt('it-standard', 'GOODS'), {}, client);

      const { result, xml } = await buildSent(data, SELLER, buyer);

      expect(result.validation.valid).toBe(true);
      expect(extractTag(xml, 'Natura')).toBe(natura);
      expect(xml).not.toContain('<DatiBollo>');
    },
    30_000,
  );

  it('a service outside Italy (N2.1) above the threshold owes the duty', async () => {
    const data = sentData(lineAt('it-standard', 'SERVICES'), {}, { country: 'Germany', vat: 'DE136695976' });

    const { xml } = await buildSent(data, SELLER, GERMAN_BUYER);

    expect(extractTag(xml, 'Natura')).toBe('N2.1');
    expect(extractTag(xml, 'ImportoBollo')).toBe('2.00');
  }, 30_000);

  it('counts only the dutiable Natura codes towards the threshold', async () => {
    const mixed = (exemptPrice: number) => ({
      client: 'client-1',
      issueDate: '2026-10-24',
      currency: 'EUR',
      lines: [
        { description: 'Esente', quantity: 1, unit: 'unit', unitPrice: exemptPrice, vatRate: 'it-esente' },
        { description: 'Export', quantity: 1, unit: 'unit', unitPrice: 500, vatRate: 'it-non-imponibile' },
      ],
    });

    const below = await buildSent(mixed(50), SELLER, ITALIAN_BUYER);
    const above = await buildSent(mixed(100), SELLER, ITALIAN_BUYER);

    expect(below.result.validation.valid).toBe(true);
    expect(below.xml).not.toContain('<DatiBollo>');
    expect(extractTag(above.xml, 'ImportoBollo')).toBe('2.00');
  }, 30_000);

  it('declares exactly the codes of the Agenzia guide, so no N3.1 to N3.4 and no N6 code owes it', () => {
    expect(einvoiceCodesFor('IT').stampDuty?.naturaCodes).toEqual(['N2.1', 'N2.2', 'N3.5', 'N3.6', 'N4']);
  });
});
