/**
 * FA(3) (PL, KSeF 2.0) format provider. REPRISED from
 * `invoice-rendering/national/fa-vat.ts` at git tag `avant-refonte-documents` (the FA(3) half only —
 * FA(2) is out of scope), ADAPTED to the current generic
 * document model exactly the way `facturx-provider.ts`/`cii-provider.ts` are: amounts come from
 * `totals/compute-totals.ts` (via `national-lines.ts`), NEVER recalculated by hand the way the old
 * `InvoiceRenderData`-based builder did (`item.quantity * item.unitPrice`, no discount concept at
 * all — this branch's descriptor now HAS one, `discountPercent`, so reusing the old arithmetic
 * verbatim would silently drop it).
 *
 * NOT wired through `structural-check.ts`/`validate-schematron.ts` (the EN 16931 gate) — FA(3) is a
 * POLISH NATIONAL schema with its OWN official XSD (`vendored/pl/schemat_FA3.xsd`, vendored
 * byte-for-byte from the reference), so it is judged by THAT XSD, never by the EN 16931 Schematron: a
 * national format's own XSD is its judge, exactly as `validate-schematron.ts`'s own header already
 * says for the two syntaxes it DOES cover. `validateXsd` (`vendored/validate-xsd.ts`) is the reprised
 * XSD half of the removed `compliance/schemas/validate.ts` — this is the first real caller since item
 * 12 left it out.
 *
 * Deliberately NOT reprised from fa-vat.ts, and why:
 *  - FA(2) / `selectFaVatVersion` — this provider only ever emits FA(3) (the KSeF 2.0 structure); FA(2)
 *    was the pre-2026-02-01 structure and has no caller in this branch's document model.
 *  - The `korFients`/faktura korygująca (credit-note) block — this branch's `invoice` descriptor has
 *    no correction-linkage shape compatible with the old one's `correction` input; a credit note
 *    reaching KSeF is a real, NAMED gap, not silently dropped.
 *
 * ## Provenance — what is and isn't asserted
 * The XML SHAPE (element names, nesting, the FA(3) mandatory `JST`/`GV` "not applicable" markers) is
 * REPRISED, not invented — see fa-vat.ts's own header at the reference for its sourcing (the published
 * KSeF 2.0 schema, crd.gov.pl). The VAT-rate → P_13_x/P_14_x summary BUCKET mapping (23%→group 1,
 * 8%→group 2, 5%→group 3) comes from that same builder. The untaxed codes and their summary fields
 * follow the vendored XSD's own documentation instead (see `untaxedRateCode`): 0 KR, 0 WDT, 0 EX, zw,
 * np I, np II and oo, with P_13_6_1 to P_13_10. A rate outside {23,22,8,7,5,0} is refused, never
 * declared as exempt.
 *
 * Not covered, because no field of the document says it: split payment (P_18A), cash accounting
 * (P_16), self-billing (P_17), and any exemption basis other than art. 113 ust. 1 i 9.
 *
 * ## A credit note is refused here, never built (issue #472)
 *
 * `options.creditNote` (a credit-note document, `../credit-note-source.ts`) makes this provider THROW
 * rather than emit anything. Polish law has no seller-issued credit-note instrument distinct from the
 * faktura korygująca: art. 106j ust. 1 ustawy o VAT covers every post-issue change (a reduction
 * included) with that ONE corrective invoice, and the FA(3) `RodzajFaktury` enumeration has `KOR` for
 * it and no "nota kredytowa" type at all (`countries/data/pl.json (section "correctionRoutes")`'s own CREDIT_NOTE fact,
 * `forbidden`, and `countries/data/pl.json (section "policy")`'s `credit-note` rules, both sourced). The Polish path
 * is therefore the INVOICE carrying `correctsInvoiceId` (below), and a credit-note document must never
 * be dressed up as one: it would be numbered in the credit-note series, not the invoice series art.
 * 106j ust. 2 pkt 2 requires. The credit note's own `download-xml` action does not offer `fa3`
 * (`credit-note.descriptor.ts`), so this throw is only reachable by a scripted caller.
 *
 * ## KOR — the faktura korygująca gap this file's own header used to name, now closed
 * `RodzajFaktury = KOR` + the `PrzyczynaKorekty`/`DaneFaKorygowanej` block, when `data.correctsInvoiceId`
 * (`descriptors/invoice.descriptor.ts`) names the invoice this one corrects — same XSD elements, same
 * relative order (`RodzajFaktury`, then this optional block, then `FaWiersz`) fa-vat.ts's own KOR mode
 * used at the reference, re-verified directly against THIS file's own vendored `schemat_FA3.xsd`
 * (`DaneFaKorygowanej`'s `xsd:choice` between `NrKSeF`+`NrKSeFFaKorygowanej` and `NrKSeFN` — see
 * `fa3-kor.ts`'s own header for which branch applies and why). `PrzyczynaKorekty` reads
 * `data.correctionReason` (`countries/data/pl.json (section "countryFields")`) when set, or else a generic, honest fallback
 * naming the corrected invoice — never an empty element (the schema allows omitting it entirely, but a
 * KOR that names no reason at all when a human COULD have typed one is a worse document than a
 * generic one). `TZnakowy`'s own `maxLength` is 240 (verified against `ElementarneTypyDanych_v10-0E.xsd`
 * directly — NOT the 256 fa-vat.ts's own comment assumed at the reference, a real, if harmless,
 * discrepancy in that file worth not repeating here).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { BadRequestException } from '@nestjs/common';

import { getIdentifier } from '@/utils/entity-identifiers';
import { guessCountryCode } from '@/utils/country-name-to-iso';
import { fromMinor } from '@/utils/financial';

import { DocumentInstanceResult, DocumentTypeDescriptor } from '../../descriptors/types';
import { computeDocumentTotals, totalsRuleOf } from '../../totals/compute-totals';
import { requireDisplayNumber, toDateOnly } from '../shared-build';
import {
  DocumentFormatBuildOptions,
  DocumentFormatBuildResult,
  DocumentFormatParty,
  DocumentFormatProvider,
} from '../format-provider';
import { localizedMention } from '../../tax/tax-engine';
import { SemanticBuildError } from '../semantic/build-semantic-invoice';
import { validateXsd } from '../vendored/validate-xsd';
import { FaVatKorContext, resolveFaVatKorContext } from './fa3-kor';
import { extractNationalLines, NationalLine } from './national-lines';
import { nationalFormatCountry } from './format-country';
import { documentCurrencyOrSellerNational } from './seller-currency';

const fa3FormatId = 'fa3';
const FA_VAT_3_NAMESPACE = 'http://crd.gov.pl/wzor/2025/06/25/13775/'; // NOSONAR - XML namespace identifier fixed by the published schema, never fetched
const FA3_XSD = 'pl/schemat_FA3.xsd';

/** Same "not applicable" address builder fa-vat.ts used: an unresolvable country falls back to the
 *  format's own country. */
function buildAddress(party: DocumentFormatParty, formatCountry: string) {
  const cc = guessCountryCode(party.country) ?? formatCountry;
  const street = party.address || '';
  const cityLine = [party.postalCode, party.city].filter(Boolean).join(' ') || '';
  const addr: Record<string, string> = { KodKraju: cc, AdresL1: street || cityLine || '-' };
  if (street && cityLine) addr.AdresL2 = cityLine;
  return addr;
}

let euVatPrefixes: ReadonlySet<string> | undefined;

/** `TKodyKrajowUE`'s enumeration, read from the vendored schema itself so the accepted `KodUE` values
 *  are exactly the ones the XSD gate checks (it includes "EL" and "XI", which are not address codes). */
function fa3EuVatPrefixes(): ReadonlySet<string> {
  if (!euVatPrefixes) {
    const xsd = fs.readFileSync(path.resolve(__dirname, '../vendored', FA3_XSD), 'utf-8');
    const block = xsd.match(/<xsd:simpleType name="TKodyKrajowUE">([\s\S]*?)<\/xsd:simpleType>/)?.[1] ?? '';
    euVatPrefixes = new Set([...block.matchAll(/<xsd:enumeration value="([A-Z]{2})"/g)].map((m) => m[1]));
  }
  return euVatPrefixes;
}

/** Podmiot2's identifier choice in `TPodmiot2`. The VAT number's own prefix decides, not the address:
 *  a domestic (or unprefixed domestic) number is a NIP, another EU prefix is KodUE + NrVatUE, anything
 *  else is NrID with the buyer's country when known. */
function fa3BuyerIdentification(
  vatId: string | undefined,
  buyerCountry: string | undefined,
  formatCountry: string,
): Record<string, string> {
  const raw = (vatId ?? '').replace(/[\s.-]/g, '').toUpperCase();
  if (!raw) return { BrakID: '1' };
  const prefix = /^[A-Z]{2}/.exec(raw)?.[0];
  const number = prefix ? raw.slice(2) : raw;
  if (prefix === formatCountry || (!prefix && (!buyerCountry || buyerCountry === formatCountry))) {
    return { NIP: number };
  }
  if (prefix && fa3EuVatPrefixes().has(prefix)) return { KodUE: prefix, NrVatUE: number };
  return { ...(buyerCountry ? { KodKraju: buyerCountry } : {}), NrID: (vatId ?? '').trim() };
}

/** FA(3) rate-bucket grouping — VERBATIM from fa-vat.ts (see this file's own header on the limitation
 *  this carries forward unchanged, never a new one). */
function summaryBucket(ratePercent: number): '23' | '8' | '5' | null {
  if (ratePercent === 23 || ratePercent === 22) return '23';
  if (ratePercent === 8 || ratePercent === 7) return '8';
  if (ratePercent === 5) return '5';
  return null;
}

/** Summary field of each untaxed `P_12` code, in the order the XSD declares them. */
const UNTAXED_SUMMARY_FIELDS = [
  ['0 KR', 'P_13_6_1'],
  ['0 WDT', 'P_13_6_2'],
  ['0 EX', 'P_13_6_3'],
  ['zw', 'P_13_7'],
  ['np I', 'P_13_8'],
  ['np II', 'P_13_9'],
  ['oo', 'P_13_10'],
] as const;

/** The legal basis of the small-business exemption (art. 106e ust. 1 pkt 19 asks for the provision). */
const ART_113_BASIS = 'art. 113 ust. 1 i 9 ustawy o VAT';

/** `P_12` of a line with no VAT. The engine's category decides; without one the sale is domestic and
 *  the catalog entry tells an exemption from a 0 % rate. */
function untaxedRateCode(line: NationalLine, buyerCountry: string): string {
  switch (line.taxCategory) {
    case 'K':
      return '0 WDT';
    case 'G':
      return '0 EX';
    case 'AE':
      // "oo" is the domestic reverse charge; a service taxed where the foreign buyer is stays "np II".
      return buyerCountry === 'PL' ? 'oo' : 'np II';
    case 'O':
      return 'np I';
    case 'E':
      return 'zw';
    case 'Z':
      return '0 KR';
    default:
      return line.rawVatRate === 'pl-exempt-113' ? 'zw' : '0 KR';
  }
}

/** FA(3) per-line `P_12` rate code. */
function lineRateCode(line: NationalLine, buyerCountry: string): string {
  const rate = line.vatRatePercent;
  if (rate === 0) return untaxedRateCode(line, buyerCountry);
  if (rate !== null && summaryBucket(rate)) return String(rate);
  throw new SemanticBuildError(
    `FA(3) cannot declare line ${line.index + 1}: VAT rate "${rate ?? 'none'}" has no P_12 code here.`,
  );
}

/** The provision an exempt line rests on. Refused when unknown: P_19 cannot be declared without it. */
function exemptionBasis(line: NationalLine): string {
  const smallBusiness =
    line.rawVatRate === 'pl-exempt-113' || line.exemptionReason === localizedMention('franchise', 'PL').text;
  if (smallBusiness) return ART_113_BASIS;
  throw new SemanticBuildError(
    `FA(3) cannot declare line ${line.index + 1} as exempt: the legal basis of the exemption is unknown.`,
  );
}

function buildFaWiersz(line: NationalLine, rateCode: string, currency: string) {
  return {
    NrWierszaFa: line.index + 1,
    P_7: line.description,
    PKWiU: '00',
    P_8A: line.unit || 'szt.',
    P_8B: Number(line.quantity.toFixed(6)),
    P_9A: Number(line.unitPrice.toFixed(8)),
    P_11: Number(fromMinor(line.netMinor, currency).toFixed(2)),
    P_12: rateCode,
  };
}

async function build(
  descriptor: DocumentTypeDescriptor,
  document: Pick<
    DocumentInstanceResult,
    'id' | 'data' | 'displayNumber' | 'status' | 'createdAt' | 'linePriceRoundedFirst'
  >,
  company: DocumentFormatParty,
  client: DocumentFormatParty,
  // OPTIONAL, matching `DocumentFormatProvider.build`'s own 5th parameter (format-provider.ts) —
  // needed HERE (unlike every other provider so far, bar facturx-provider.ts's own PDF reference
  // labels) to look up the ORIGINAL invoice this one corrects, tenant-scoped: see fa3-kor.ts's own
  // header. Absent only for a caller that has no companyId to give (none today — both real callers,
  // `ksef-transport.ts` and `documents.service.ts#downloadDocumentFormat`, already pass one) — a
  // document that names `correctsInvoiceId` with no `companyId` on hand refuses loudly below, rather
  // than silently building an ordinary (RodzajFaktury=VAT) invoice for what the data itself flags as a
  // correction.
  companyId?: string,
  options?: DocumentFormatBuildOptions,
): Promise<DocumentFormatBuildResult> {
  if (options?.creditNote) {
    // See this file's own header, "A credit note is refused here".
    throw new SemanticBuildError(
      'FA(3) has no credit-note document: under art. 106j ust. 1 ustawy o VAT a Polish seller corrects ' +
        'an invoice with a faktura korygująca (RodzajFaktury KOR), which is an INVOICE carrying ' +
        '"correctsInvoiceId", numbered in the invoice series. Issue the correction as an invoice instead.',
    );
  }
  const data = (document.data ?? {}) as Record<string, unknown>;
  const totals = computeDocumentTotals(descriptor, data, totalsRuleOf(document));
  const lines = extractNationalLines(data, totals);
  const currency = documentCurrencyOrSellerNational(totals.currency, company);
  const formatCountry = nationalFormatCountry(fa3FormatId);

  // ── KOR (faktura korygująca) — see this file's own header and fa3-kor.ts's for the full design. ──
  const correctsInvoiceId =
    typeof data.correctsInvoiceId === 'string' && data.correctsInvoiceId.trim()
      ? data.correctsInvoiceId
      : undefined;
  let korContext: FaVatKorContext | undefined;
  if (correctsInvoiceId) {
    if (!companyId) {
      throw new BadRequestException(
        'Cannot build a Polish faktura korygująca (KOR): no company context was supplied to the FA(3) ' +
          'builder to look up the corrected invoice — this is an internal wiring gap, not a data problem.',
      );
    }
    korContext = await resolveFaVatKorContext(companyId, correctsInvoiceId);
  }

  // Never a `'DRAFT'` placeholder - see `shared-build.ts#requireDisplayNumber`'s own header.
  const invoiceNumber = requireDisplayNumber(document);
  const issueDate = toDateOnly(data.issueDate);
  // "DataWytworzeniaFa" — full datetime, no millis/zone suffix, same convention fa-vat.ts used.
  const creationSource =
    typeof data.issueDate === 'string' ? new Date(data.issueDate) : (document.createdAt ?? new Date());
  const creationDt = (Number.isNaN(creationSource.getTime()) ? new Date() : creationSource)
    .toISOString()
    .split('.')[0];

  const sellerNip = (getIdentifier(company, 'VAT') || '').replace(/^[A-Z]{2}/, '');
  const buyerIdentification = fa3BuyerIdentification(
    getIdentifier(client, 'VAT') || undefined,
    guessCountryCode(client.country),
    formatCountry,
  );

  // ── P_13_x / P_14_x summary buckets — see this file's own header on the verbatim, bounded gap. ──
  const bucketTotals: Record<'23' | '8' | '5', { netMinor: number; vatMinor: number }> = {
    '23': { netMinor: 0, vatMinor: 0 },
    '8': { netMinor: 0, vatMinor: 0 },
    '5': { netMinor: 0, vatMinor: 0 },
  };
  for (const entry of totals.vatBreakdown) {
    const bucket = summaryBucket(entry.ratePercent);
    if (!bucket) continue;
    bucketTotals[bucket].netMinor += entry.baseMinor;
    bucketTotals[bucket].vatMinor += entry.vatMinor;
  }
  const faSummary: Record<string, string> = {};
  if (bucketTotals['23'].netMinor > 0) {
    faSummary.P_13_1 = fromMinor(bucketTotals['23'].netMinor, currency).toFixed(2);
    faSummary.P_14_1 = fromMinor(bucketTotals['23'].vatMinor, currency).toFixed(2);
  }
  if (bucketTotals['8'].netMinor > 0) {
    faSummary.P_13_2 = fromMinor(bucketTotals['8'].netMinor, currency).toFixed(2);
    faSummary.P_14_2 = fromMinor(bucketTotals['8'].vatMinor, currency).toFixed(2);
  }
  if (bucketTotals['5'].netMinor > 0) {
    faSummary.P_13_3 = fromMinor(bucketTotals['5'].netMinor, currency).toFixed(2);
    faSummary.P_14_3 = fromMinor(bucketTotals['5'].vatMinor, currency).toFixed(2);
  }
  // 0 %, exempt, outside-Poland and reverse-charge sales are summed per line: one 0 rate covers them
  // all in `totals.vatBreakdown`.
  const buyerCountry = guessCountryCode(client.country) ?? formatCountry;
  const rateCodes = lines.map((line) => lineRateCode(line, buyerCountry));
  for (const [code, field] of UNTAXED_SUMMARY_FIELDS) {
    const matching = lines.filter((_, i) => rateCodes[i] === code);
    if (matching.length === 0) continue;
    const netMinor = matching.reduce((sum, line) => sum + line.netMinor, 0);
    faSummary[field] = fromMinor(netMinor, currency).toFixed(2);
  }
  const reverseCharge = lines.some((line) => line.taxCategory === 'AE');
  const exemptLines = lines.filter((_, i) => rateCodes[i] === 'zw');
  const exemption = exemptLines.length
    ? { P_19: '1', P_19A: [...new Set(exemptLines.map(exemptionBasis))].join(', ') }
    : { P_19N: '1' };

  const podmiot2: Record<string, unknown> = {
    DaneIdentyfikacyjne: { ...buyerIdentification, Nazwa: client.name },
    Adres: buildAddress(client, formatCountry),
    ...(client.email || client.phone
      ? {
          DaneKontaktowe: {
            ...(client.email ? { Email: client.email } : {}),
            ...(client.phone ? { Telefon: client.phone } : {}),
          },
        }
      : {}),
    // Mandatory in FA(3) (xsd:element, minOccurs defaults to 1) — this product supports neither JST
    // sub-unit invoicing nor VAT-group membership, so both are always "2" (Nie), the same
    // "not applicable" convention Adnotacje already uses below. See fa-vat.ts's own header at the
    // reference for the sourcing of this being mandatory (the published KSeF 2.0 schema).
    JST: 2,
    GV: 2,
  };

  // ── KOR block — PrzyczynaKorekty (optional per the XSD, always sent when correcting: see this
  //    file's own header on why an empty one is worse than a generic fallback) + the mandatory
  //    DaneFaKorygowanej entry, `xsd:choice`d between `korContext.originalKsefNumber` and `NrKSeFN`
  //    (fa3-kor.ts's own header). Spread right after `RodzajFaktury`, before `FaWiersz` — the exact
  //    relative order `schemat_FA3.xsd` declares for this optional sequence. ──
  const reason = (
    (typeof data.correctionReason === 'string' ? data.correctionReason.trim() : '') ||
    `Korekta faktury ${korContext?.originalDisplayNumber ?? ''}`.trim()
  ).slice(0, 240);
  const korFields = korContext
    ? {
        PrzyczynaKorekty: reason,
        DaneFaKorygowanej: [
          {
            DataWystFaKorygowanej: korContext.originalIssueDate,
            NrFaKorygowanej: korContext.originalDisplayNumber.slice(0, 240),
            ...(korContext.originalKsefNumber
              ? { NrKSeF: '1', NrKSeFFaKorygowanej: korContext.originalKsefNumber }
              : { NrKSeFN: '1' }),
          },
        ],
      }
    : {};

  const fa = {
    Faktura: {
      '@': {
        xmlns: FA_VAT_3_NAMESPACE,
        'xmlns:etd': 'http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2022/01/05/eD/DefinicjeTypy/', // NOSONAR - XML namespace identifier fixed by the published schema, never fetched
      },
      Naglowek: {
        KodFormularza: { '@': { kodSystemowy: 'FA (3)', wersjaSchemy: '1-0E' }, '#': 'FA' },
        WariantFormularza: 3,
        DataWytworzeniaFa: creationDt,
        SystemInfo: 'invoicerr',
      },
      Podmiot1: {
        PrefiksPodatnika: formatCountry,
        DaneIdentyfikacyjne: { NIP: sellerNip, Nazwa: company.name },
        Adres: buildAddress(company, formatCountry),
        ...(company.email || company.phone
          ? {
              DaneKontaktowe: {
                ...(company.email ? { Email: company.email } : {}),
                ...(company.phone ? { Telefon: company.phone } : {}),
              },
            }
          : {}),
      },
      Podmiot2: podmiot2,
      Fa: {
        KodWaluty: currency,
        P_1: issueDate,
        P_2: invoiceNumber,
        ...faSummary,
        P_15: Number(fromMinor(totals.grossMinor, currency).toFixed(2)),
        Adnotacje: {
          P_16: '2',
          P_17: '2',
          P_18: reverseCharge ? '1' : '2',
          P_18A: '2',
          Zwolnienie: exemption,
          NoweSrodkiTransportu: { P_22N: '1' },
          P_23: '2',
          PMarzy: { P_PMarzyN: '1' },
        },
        RodzajFaktury: korContext ? 'KOR' : 'VAT',
        ...korFields,
        FaWiersz: lines.map((line, i) => buildFaWiersz(line, rateCodes[i], currency)),
      },
      Stopka: {
        Informacje: { StopkaFaktury: `Faktura ${invoiceNumber}` },
      },
    },
  };

  const builder = await import('xmlbuilder2');
  const doc = builder.create(fa as Record<string, unknown>, { format: 'fragment' });
  const xml = doc.end({ prettyPrint: true });

  const xsd = await validateXsd(xml, FA3_XSD);
  return { bytes: new TextEncoder().encode(xml), validation: { valid: xsd.valid, errors: xsd.errors } };
}

export const fa3FormatProvider: DocumentFormatProvider = {
  id: fa3FormatId,
  syntax: 'FA_VAT_3',
  mime: 'application/xml',
  build,
};
