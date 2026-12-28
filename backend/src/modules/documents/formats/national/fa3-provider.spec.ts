/**
 * fa3-provider.ts — proves the REAL vendored `schemat_FA3.xsd` actually
 * judges what this provider emits (never a home-made replacement — see `vendored/validate-xsd.ts`'s
 * own header), that an amount TRACES from the document's own data through `compute-totals.ts` to a
 * specific XML field (never recomputed by this provider), and that the gate is not decorative: strip
 * one mandatory element from an otherwise-valid document and the SAME schema says so.
 *
 * The KOR describe block below proves the SAME thing for `RodzajFaktury = KOR` — the real XSD accepts
 * a well-formed correction, refuses when it isn't — and that a non-Polish/non-correcting invoice is
 * byte-for-byte unaffected by any of this (`fa3-kor.spec.ts` already proves the branching logic in
 * isolation; this file proves the full XML this provider actually emits from it).
 */
import { vi, type Mock } from 'vitest';
import { BadRequestException } from '@nestjs/common';

import { buildInvoiceDescriptor } from '../../descriptors/invoice.descriptor';
import { DocumentTypeDescriptor } from '../../descriptors/types';
import * as authorityEventsPersistence from '../../conformity/authority-events.persistence';
import * as persistence from '../../persistence';
import { DocumentFormatParty } from '../format-provider';
import { validateXsd } from '../vendored/validate-xsd';
import { fa3FormatProvider } from './fa3-provider';

vi.mock('../../persistence');
vi.mock('../../conformity/authority-events.persistence');

const findOwnedDocument = persistence.findOwnedDocument as Mock;
const listAuthorityEvents = authorityEventsPersistence.listAuthorityEvents as Mock;

const descriptor: DocumentTypeDescriptor = buildInvoiceDescriptor();

const SELLER: DocumentFormatParty = {
  name: 'Kowalski Consulting Sp. z o.o.',
  address: 'ul. Testowa 1',
  city: 'Warszawa',
  postalCode: '00-001',
  country: 'Poland',
  email: 'kontakt@kowalski.example',
  // A structurally valid NIP (schemat_FA3's own `[1-9]((\d[1-9])|([1-9]\d))\d{7}` pattern — 10
  // digits, cannot start with 0, cannot have "00" in positions 2-3) — this is the well-known
  // Ministry-of-Finance TEST NIP, not a real taxpayer.
  partyIdentifiers: [{ scheme: 'VAT', value: 'PL5260001246' }],
};

const BUYER: DocumentFormatParty = {
  name: 'Nowak Sp. z o.o.',
  address: 'ul. Kupiecka 2',
  city: 'Kraków',
  postalCode: '31-010',
  country: 'Poland',
  partyIdentifiers: [{ scheme: 'VAT', value: 'PL9876543210' }],
};

/**
 * Hand-computed fixture — the amounts below are computed BEFORE the build, so that the test
 * traces a precise amount through to the XML field that carries it, rather than settling for a
 * mere "it builds without error".
 *
 *  - Line 1: 2 × 500.00 PLN @ 23% VAT, no discount → net 1000.00; VAT 230.00; gross 1230.00.
 *  - Line 2: 1 × 200.00 PLN @ 8% VAT, 10% discount → net AFTER discount 180.00 (200 × 0.90); VAT
 *    14.40 (8% of 180); gross 194.40.
 *  - Document total: net 1180.00; VAT 244.40; gross 1424.40.
 */
const VALID_DATA = {
  client: 'client-1',
  issueDate: '2026-09-15',
  dueDate: '2026-10-15',
  currency: 'PLN',
  lines: [
    { description: 'Usługa doradcza', quantity: 2, unit: 'godz.', unitPrice: 500, vatRate: '23' },
    {
      description: 'Wsparcie techniczne',
      quantity: 1,
      unit: 'szt.',
      unitPrice: 200,
      vatRate: '8',
      discountPercent: 10,
    },
  ],
};

function extractTag(xml: string, tag: string): string | undefined {
  const m = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m?.[1];
}

function document(data: unknown, displayNumber = 'FA-2026-0001') {
  return { id: 'doc-1', data, displayNumber, status: 'sending', createdAt: new Date('2026-09-15T10:00:00Z') };
}

describe('fa3-provider — FA(3) gated by the REAL vendored schemat_FA3.xsd', () => {
  it('declares itself correctly for the format registry / download-xml param', () => {
    expect(fa3FormatProvider.id).toBe('fa3');
    expect(fa3FormatProvider.mime).toBe('application/xml');
  });

  it('a VALID document: passes the real XSD, and the computed amount reaches the right field', async () => {
    const result = await fa3FormatProvider.build(descriptor, document(VALID_DATA), SELLER, BUYER);

    expect(result.validation.valid).toBe(true);
    expect(result.validation.errors).toEqual([]);

    const xml = new TextDecoder().decode(result.bytes);

    // Line 1's net (1000.00, no discount) reaches P_11 verbatim from compute-totals.ts, never
    // recomputed here.
    expect(xml).toMatch(/<P_7>Usługa doradcza<\/P_7>/);
    expect(xml).toMatch(/<P_11>1000<\/P_11>/);
    // Line 2's net is the DISCOUNTED 180.00 (200 × 0.90), not the sticker 200 — proves the discount
    // is applied before this provider ever sees the number (compute-totals.ts's own job).
    expect(xml).toMatch(/<P_9A>200<\/P_9A>/); // raw unit price, unaffected by the discount
    expect(xml).toMatch(/<P_11>180<\/P_11>/); // discounted net
    // Per-rate summary buckets: 23% bucket is P_13_1/P_14_1, 8% bucket is P_13_2/P_14_2.
    expect(extractTag(xml, 'P_13_1')).toBe('1000.00');
    expect(extractTag(xml, 'P_14_1')).toBe('230.00');
    expect(extractTag(xml, 'P_13_2')).toBe('180.00');
    expect(extractTag(xml, 'P_14_2')).toBe('14.40');
    // Grand total (P_15) is the document's own gross, from totals.grossMinor (P_15 is a numeric
    // field, like P_11 — xmlbuilder2 renders the JS Number, so a whole-cents total loses its
    // trailing zero the same way "1000" does above; this is a formatting artifact of the field's
    // NUMERIC type, not a wrong amount).
    expect(extractTag(xml, 'P_15')).toBe('1424.4');
    // NIP stripped of its "PL" prefix, per the FA(3) TIdentyfikator shape.
    expect(extractTag(xml, 'NIP')).toBe('5260001246');
  });

  it('a seller with no VAT identifier: the REAL XSD refuses it (NIP pattern), never a silent pass', async () => {
    const sellerNoVat: DocumentFormatParty = { ...SELLER, partyIdentifiers: [] };
    const result = await fa3FormatProvider.build(descriptor, document(VALID_DATA), sellerNoVat, BUYER);

    expect(result.validation.valid).toBe(false);
    expect(result.validation.errors.length).toBeGreaterThan(0);
  });

  it('MUTATION-STYLE PROOF: stripping a mandatory field (P_1, issue date) from an otherwise-valid document makes the SAME schema reject it', async () => {
    const result = await fa3FormatProvider.build(descriptor, document(VALID_DATA), SELLER, BUYER);
    expect(result.validation.valid).toBe(true);
    const validXml = new TextDecoder().decode(result.bytes);

    const mutatedXml = validXml.replace(/<P_1>[^<]*<\/P_1>/, '');
    expect(mutatedXml).not.toBe(validXml);

    const directResult = await validateXsd(mutatedXml, 'pl/schemat_FA3.xsd');
    expect(directResult.valid).toBe(false);
    expect(directResult.errors.length).toBeGreaterThan(0);
    // The error cites the missing element by name — the gate is not decorative.
    expect(directResult.errors.join(' ')).toMatch(/P_1/);
  });
});

// A structurally valid `TNumerKSeF` (schemat_FA3.xsd's own pattern).
const VALID_KSEF_NUMBER = '5260001246-20260901-010203-040506-AB';

describe('fa3-provider — KOR (faktura korygująca) mode', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('data.correctsInvoiceId set, the original was cleared through KSeF: RodzajFaktury=KOR, the real XSD accepts it, and the choice+choice element names the ORIGINAL by its own KSeF number', async () => {
    findOwnedDocument.mockResolvedValue({
      id: 'orig-1',
      displayNumber: 'FA-2026-0001',
      channelProviderId: 'ksef',
      data: { issueDate: '2026-09-01' },
    });
    listAuthorityEvents.mockResolvedValue([
      { providerId: 'ksef', rawPayload: { ksefNumber: VALID_KSEF_NUMBER }, observedAt: new Date() },
    ]);

    const correctionData = {
      ...VALID_DATA,
      correctsInvoiceId: 'orig-1',
      correctionReason: 'Correction de la quantité de la ligne 1',
    };
    const result = await fa3FormatProvider.build(
      descriptor,
      document(correctionData, 'FA-2026-0099'),
      SELLER,
      BUYER,
      'company-1',
    );

    expect(result.validation.errors).toEqual([]);
    expect(result.validation.valid).toBe(true);
    const xml = new TextDecoder().decode(result.bytes);

    expect(xml).toMatch(/<RodzajFaktury>KOR<\/RodzajFaktury>/);
    expect(xml).toMatch(/<PrzyczynaKorekty>Correction de la quantité de la ligne 1<\/PrzyczynaKorekty>/);
    expect(xml).toMatch(/<DataWystFaKorygowanej>2026-09-01<\/DataWystFaKorygowanej>/);
    expect(xml).toMatch(/<NrFaKorygowanej>FA-2026-0001<\/NrFaKorygowanej>/);
    expect(xml).toMatch(/<NrKSeF>1<\/NrKSeF>/);
    expect(xml).toMatch(new RegExp(`<NrKSeFFaKorygowanej>${VALID_KSEF_NUMBER}</NrKSeFFaKorygowanej>`));
    expect(xml).not.toMatch(/NrKSeFN/);
  });

  it('data.correctsInvoiceId set, the original was never sent through KSeF (a different channel): still builds+validates, using NrKSeFN — the statutory exception, never a refusal', async () => {
    findOwnedDocument.mockResolvedValue({
      id: 'orig-2',
      displayNumber: 'FA-2026-0002',
      channelProviderId: 'email',
      data: { issueDate: '2026-09-02' },
    });

    const correctionData = { ...VALID_DATA, correctsInvoiceId: 'orig-2' };
    const result = await fa3FormatProvider.build(
      descriptor,
      document(correctionData, 'FA-2026-0098'),
      SELLER,
      BUYER,
      'company-1',
    );

    expect(result.validation.valid).toBe(true);
    expect(result.validation.errors).toEqual([]);
    const xml = new TextDecoder().decode(result.bytes);

    expect(xml).toMatch(/<RodzajFaktury>KOR<\/RodzajFaktury>/);
    expect(xml).toMatch(/<NrKSeFN>1<\/NrKSeFN>/);
    expect(xml).not.toMatch(/<NrKSeFFaKorygowanej>/);
    expect(listAuthorityEvents).not.toHaveBeenCalled();
    // No `correctionReason` submitted — falls back to a generic, honest reason naming the corrected
    // invoice, never an empty PrzyczynaKorekty.
    expect(xml).toMatch(/<PrzyczynaKorekty>Korekta faktury FA-2026-0002<\/PrzyczynaKorekty>/);
  });

  it('refuses (never silently builds an ordinary invoice) when the original was submitted through KSeF but no CLEARED ksefNumber is on file yet', async () => {
    findOwnedDocument.mockResolvedValue({
      id: 'orig-3',
      displayNumber: 'FA-2026-0003',
      channelProviderId: 'ksef',
      data: { issueDate: '2026-09-03' },
    });
    listAuthorityEvents.mockResolvedValue([]);

    const correctionData = { ...VALID_DATA, correctsInvoiceId: 'orig-3' };
    await expect(
      fa3FormatProvider.build(descriptor, document(correctionData), SELLER, BUYER, 'company-1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses when correctsInvoiceId is set but no companyId is supplied to the builder — an internal wiring gap, never a silent RodzajFaktury=VAT for data that flags a correction', async () => {
    const correctionData = { ...VALID_DATA, correctsInvoiceId: 'orig-1' };
    await expect(
      fa3FormatProvider.build(descriptor, document(correctionData), SELLER, BUYER),
    ).rejects.toThrow(BadRequestException);
    expect(findOwnedDocument).not.toHaveBeenCalled();
  });

  it('an ORDINARY invoice (no correctsInvoiceId): byte-for-byte unaffected — RodzajFaktury=VAT, no KOR block, and the persistence/authority-events stores are never even touched', async () => {
    const result = await fa3FormatProvider.build(
      descriptor,
      document(VALID_DATA),
      SELLER,
      BUYER,
      'company-1',
    );
    expect(result.validation.valid).toBe(true);
    const xml = new TextDecoder().decode(result.bytes);

    expect(xml).toMatch(/<RodzajFaktury>VAT<\/RodzajFaktury>/);
    expect(xml).not.toMatch(/PrzyczynaKorekty|DaneFaKorygowanej|NrKSeFN/);
    expect(findOwnedDocument).not.toHaveBeenCalled();
    expect(listAuthorityEvents).not.toHaveBeenCalled();
  });
});

describe('fa3-provider - currency fallback', () => {
  it('a document with no currency builds the same file as one in PLN, for a Polish seller', async () => {
    const { currency, ...withoutCurrency } = VALID_DATA;
    const withCurrency = await fa3FormatProvider.build(descriptor, document(VALID_DATA), SELLER, BUYER);
    const withFallback = await fa3FormatProvider.build(descriptor, document(withoutCurrency), SELLER, BUYER);

    expect(currency).toBe('PLN');
    expect(new TextDecoder().decode(withFallback.bytes)).toBe(new TextDecoder().decode(withCurrency.bytes));
  });
});

describe('fa3-provider - buyer identification (Podmiot2)', () => {
  async function buildFor(buyer: Partial<DocumentFormatParty>) {
    const result = await fa3FormatProvider.build(descriptor, document(VALID_DATA), SELLER, {
      ...BUYER,
      ...buyer,
    });
    const xml = new TextDecoder().decode(result.bytes);
    const podmiot2 = xml.match(/<Podmiot2>[\s\S]*?<\/Podmiot2>/)?.[0] ?? '';
    return { result, podmiot2 };
  }

  it('an EU buyer with its own VAT number: KodUE + NrVatUE without the prefix, no NIP, and the real XSD accepts it', async () => {
    const { result, podmiot2 } = await buildFor({
      name: 'Dupont SAS',
      address: '1 rue de la Paix',
      city: 'Paris',
      postalCode: '75002',
      country: 'France',
      partyIdentifiers: [{ scheme: 'VAT', value: 'FR40303265045' }],
    });

    expect(result.validation.errors).toEqual([]);
    expect(result.validation.valid).toBe(true);
    expect(extractTag(podmiot2, 'KodUE')).toBe('FR');
    expect(extractTag(podmiot2, 'NrVatUE')).toBe('40303265045');
    expect(podmiot2).not.toMatch(/<NIP>/);
  });

  it('a Greek buyer: KodUE is the VAT prefix EL, not the ISO address code', async () => {
    const { result, podmiot2 } = await buildFor({
      city: 'Athens',
      postalCode: '10431',
      country: 'Greece',
      partyIdentifiers: [{ scheme: 'VAT', value: 'EL094259216' }],
    });

    expect(result.validation.errors).toEqual([]);
    expect(extractTag(podmiot2, 'KodUE')).toBe('EL');
    expect(extractTag(podmiot2, 'NrVatUE')).toBe('094259216');
  });

  it('a domestic buyer keeps its NIP, prefixed or not', async () => {
    for (const value of ['PL9876543210', '9876543210']) {
      const { result, podmiot2 } = await buildFor({ partyIdentifiers: [{ scheme: 'VAT', value }] });

      expect(result.validation.errors).toEqual([]);
      expect(extractTag(podmiot2, 'NIP')).toBe('9876543210');
      expect(podmiot2).not.toMatch(/<KodUE>|<NrID>/);
    }
  });

  it('a buyer outside the EU with a tax identifier: KodKraju + NrID, and the real XSD accepts it', async () => {
    const { result, podmiot2 } = await buildFor({
      city: 'Zurich',
      postalCode: '8001',
      country: 'Switzerland',
      partyIdentifiers: [{ scheme: 'VAT', value: 'CHE-123.456.788' }],
    });

    expect(result.validation.errors).toEqual([]);
    expect(extractTag(podmiot2, 'KodKraju')).toBe('CH');
    expect(extractTag(podmiot2, 'NrID')).toBe('CHE-123.456.788');
    expect(podmiot2).not.toMatch(/<NIP>|<KodUE>/);
  });

  it('the VAT prefix decides, not the address: a buyer located in Poland with a German VAT number gets KodUE DE', async () => {
    const { result, podmiot2 } = await buildFor({
      partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
    });

    expect(result.validation.errors).toEqual([]);
    expect(extractTag(podmiot2, 'KodUE')).toBe('DE');
    expect(extractTag(podmiot2, 'NrVatUE')).toBe('123456789');
    expect(podmiot2).not.toMatch(/<NIP>/);
  });

  it('takes the address country from the stored code when the name is in another language', async () => {
    const { result, podmiot2 } = await buildFor({
      country: 'Deutschland',
      countryCode: 'DE',
      partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }],
    });

    expect(result.validation.errors).toEqual([]);
    expect(extractTag(podmiot2, 'KodKraju')).toBe('DE');
  });

  it('a buyer with no VAT number keeps BrakID', async () => {
    const { result, podmiot2 } = await buildFor({ partyIdentifiers: [] });

    expect(result.validation.errors).toEqual([]);
    expect(extractTag(podmiot2, 'BrakID')).toBe('1');
  });
});

describe('fa3-provider - untaxed sales (P_12, P_13_x, P_18, P_19)', () => {
  async function buildLine(line: Record<string, unknown>, buyer: Partial<DocumentFormatParty> = {}) {
    const data = {
      ...VALID_DATA,
      lines: [{ description: 'Item', quantity: 1, unit: 'szt', unitPrice: 100, vatRate: '0', ...line }],
    };
    const result = await fa3FormatProvider.build(descriptor, document(data), SELLER, { ...BUYER, ...buyer });
    expect(result.validation.errors).toEqual([]);
    return new TextDecoder().decode(result.bytes);
  }

  const GERMAN = { country: 'Germany', partyIdentifiers: [{ scheme: 'VAT', value: 'DE123456789' }] };
  const SWISS = { country: 'Switzerland', partyIdentifiers: [] };

  it.each([
    ['domestic 0 %', { vatRate: 'pl-zero' }, {}, '0 KR', 'P_13_6_1', '2'],
    ['intra-EU supply of goods', { __crossBorderCategory: 'K' }, GERMAN, '0 WDT', 'P_13_6_2', '2'],
    ['export of goods', { __crossBorderCategory: 'G' }, SWISS, '0 EX', 'P_13_6_3', '2'],
    ['EU service, reverse charge', { __crossBorderCategory: 'AE' }, GERMAN, 'np II', 'P_13_9', '1'],
    [
      'EU service, buyer country name in another language',
      { __crossBorderCategory: 'AE' },
      { ...GERMAN, country: 'Deutschland', countryCode: 'DE' },
      'np II',
      'P_13_9',
      '1',
    ],
    ['domestic reverse charge', { __crossBorderCategory: 'AE' }, {}, 'oo', 'P_13_10', '1'],
    ['service outside the EU', { __crossBorderCategory: 'O' }, SWISS, 'np I', 'P_13_8', '2'],
  ])('%s', async (_name, line, buyer, rateCode, summaryField, reverseCharge) => {
    const xml = await buildLine(line, buyer);

    expect(extractTag(xml, 'P_12')).toBe(rateCode);
    expect(extractTag(xml, summaryField)).toBe('100.00');
    expect(extractTag(xml, 'P_18')).toBe(reverseCharge);
    expect(extractTag(xml, 'P_19N')).toBe('1');
    expect(xml).not.toMatch(/<P_13_7>/);
  });

  it.each([
    ['the art. 113 catalog entry', { vatRate: 'pl-exempt-113' }],
    [
      'an art. 113 seller resolved by the tax engine',
      {
        __crossBorderCategory: 'E',
        __crossBorderExemptionReason: 'Zwolnienie od podatku na podstawie art. 113 ust. 1 i 9 ustawy o VAT',
      },
    ],
  ])('exempt sale, %s: zw, P_13_7, P_19 and its legal basis', async (_name, line) => {
    const xml = await buildLine(line);

    expect(extractTag(xml, 'P_12')).toBe('zw');
    expect(extractTag(xml, 'P_13_7')).toBe('100.00');
    expect(extractTag(xml, 'P_19')).toBe('1');
    expect(extractTag(xml, 'P_19A')).toBe('art. 113 ust. 1 i 9 ustawy o VAT');
    expect(xml).not.toMatch(/<P_19N>/);
  });

  it('refuses an exempt line with no known legal basis', async () => {
    await expect(buildLine({ __crossBorderCategory: 'E' })).rejects.toThrow(/legal basis/);
  });

  it('refuses a rate with no code instead of declaring it exempt', async () => {
    await expect(buildLine({ vatRate: '19' })).rejects.toThrow(/no P_12 code/);
  });
});

describe('fa3-provider - declarations of the seller and of the invoice (P_16, P_18A, P_19A)', () => {
  const CASH_SELLER: DocumentFormatParty = { ...SELLER, reportingProfile: { cashAccounting: 'USED' } };

  async function build(data: Record<string, unknown>, seller = SELLER, companyId?: string) {
    const result = await fa3FormatProvider.build(descriptor, document(data), seller, BUYER, companyId);
    expect(result.validation.errors).toEqual([]);
    return new TextDecoder().decode(result.bytes);
  }

  const lines = (...overrides: Record<string, unknown>[]) => ({
    ...VALID_DATA,
    lines: overrides.map((line) => ({
      description: 'Item',
      quantity: 1,
      unit: 'szt',
      unitPrice: 100,
      vatRate: '23',
      ...line,
    })),
  });

  it('declares neither cash method nor split payment when nothing is declared', async () => {
    const xml = await build(VALID_DATA);

    expect(extractTag(xml, 'P_16')).toBe('2');
    expect(extractTag(xml, 'P_18A')).toBe('2');
  });

  it('P_16 = 1 for a seller who declares the cash method', async () => {
    expect(extractTag(await build(VALID_DATA, CASH_SELLER), 'P_16')).toBe('1');
  });

  it('P_16 = 2 for a seller who declares not using the cash method', async () => {
    const seller = { ...SELLER, reportingProfile: { cashAccounting: 'NOT_USED' } };

    expect(extractTag(await build(VALID_DATA, seller), 'P_16')).toBe('2');
  });

  it('P_16 = 2 for an invoice made only of intra-Community supplies', async () => {
    const xml = await build(lines({ vatRate: '0', __crossBorderCategory: 'K' }), CASH_SELLER);

    expect(extractTag(xml, 'P_16')).toBe('2');
  });

  it('P_16 = 1 when only some lines are intra-Community supplies', async () => {
    const xml = await build(lines({ vatRate: '0', __crossBorderCategory: 'K' }, {}), CASH_SELLER);

    expect(extractTag(xml, 'P_16')).toBe('1');
  });

  it('P_18A = 1 when the invoice declares split payment', async () => {
    expect(extractTag(await build({ ...VALID_DATA, splitPayment: true }), 'P_18A')).toBe('1');
  });

  it('a KOR invoice carries the same flags', async () => {
    findOwnedDocument.mockResolvedValue({
      id: 'invoice-original',
      displayNumber: 'FA-2026-0000',
      data: { issueDate: '2026-09-01' },
      channelProviderId: null,
    });

    const xml = await build(
      { ...VALID_DATA, correctsInvoiceId: 'invoice-original', splitPayment: true },
      CASH_SELLER,
      'company-1',
    );

    expect(extractTag(xml, 'RodzajFaktury')).toBe('KOR');
    expect(extractTag(xml, 'P_16')).toBe('1');
    expect(extractTag(xml, 'P_18A')).toBe('1');
  });

  it('writes the stated basis of an exemption other than art. 113 to P_19A', async () => {
    const xml = await build(
      lines({ vatRate: 'pl-exempt-other', exemptionBasis: ' art. 43 ust. 1 pkt 26 ustawy o VAT ' }),
    );

    expect(extractTag(xml, 'P_12')).toBe('zw');
    expect(extractTag(xml, 'P_19')).toBe('1');
    expect(extractTag(xml, 'P_19A')).toBe('art. 43 ust. 1 pkt 26 ustawy o VAT');
  });

  it('writes no P_19A on an invoice with no exempt line', async () => {
    expect(await build(VALID_DATA)).not.toMatch(/<P_19A>/);
  });

  it('refuses such a line without a basis and names the field', async () => {
    await expect(build(lines({ vatRate: 'pl-exempt-other' }))).rejects.toThrow(/"Exemption legal basis"/);
  });
});

describe('fa3-provider - supply date (P_6, P_6A)', () => {
  // VALID_DATA is issued on 2026-09-15. One entry per line, `undefined` for an undated one.
  async function buildDated(dates: (string | undefined)[], extra: Record<string, unknown> = {}) {
    const data = {
      ...VALID_DATA,
      ...extra,
      lines: dates.map((date) => ({
        description: 'Item',
        quantity: 1,
        unit: 'szt',
        unitPrice: 100,
        vatRate: '23',
        ...(date ? { date } : {}),
      })),
    };
    const result = await fa3FormatProvider.build(descriptor, document(data), SELLER, BUYER, 'company-1');
    expect(result.validation.errors).toEqual([]);
    return new TextDecoder().decode(result.bytes);
  }

  const lineSupplyDates = (xml: string) =>
    [...xml.matchAll(/<FaWiersz>[\s\S]*?<\/FaWiersz>/g)].map(([row]) => extractTag(row, 'P_6A'));

  it('no dated line: neither P_6 nor P_6A', async () => {
    expect(await buildDated([undefined, undefined])).not.toMatch(/<P_6|<OkresFa>/);
  });

  it('one date on every line, other than the issue date: P_6 right after P_2, no P_6A', async () => {
    const xml = await buildDated(['2026-08-31T00:00:00.000Z', '2026-08-31']);

    expect(xml).toMatch(/<\/P_2>\s*<P_6>2026-08-31<\/P_6>\s*<P_13_1>/);
    expect(xml).not.toMatch(/<P_6A>|<OkresFa>/);
  });

  it('one date on every line, equal to the issue date: nothing', async () => {
    expect(await buildDated(['2026-09-15', '2026-09-15'])).not.toMatch(/<P_6|<OkresFa>/);
  });

  it('differing dates: P_6A on each line, between NrWierszaFa and P_7, no P_6 and no OkresFa', async () => {
    const xml = await buildDated(['2026-08-10', '2026-08-31']);

    expect(lineSupplyDates(xml)).toEqual(['2026-08-10', '2026-08-31']);
    expect(xml).toMatch(/<\/NrWierszaFa>\s*<P_6A>2026-08-10<\/P_6A>\s*<P_7>/);
    expect(xml).not.toMatch(/<P_6>|<OkresFa>/);
  });

  it('partly dated: P_6A on the dated line only, the undated one counting as the issue date', async () => {
    const xml = await buildDated(['2026-08-31', undefined]);

    expect(lineSupplyDates(xml)).toEqual(['2026-08-31', undefined]);
    expect(xml).not.toMatch(/<P_6>/);
  });

  it('differing dates, one of them the issue date: P_6A on the other line only', async () => {
    const xml = await buildDated(['2026-08-31', '2026-09-15']);

    expect(lineSupplyDates(xml)).toEqual(['2026-08-31', undefined]);
    expect(xml).not.toMatch(/<P_6>/);
  });

  describe('on a KOR invoice', () => {
    beforeEach(() => {
      findOwnedDocument.mockResolvedValue({
        id: 'orig-1',
        displayNumber: 'FA-2026-0000',
        channelProviderId: 'email',
        data: { issueDate: '2026-09-01T00:00:00.000Z' },
      });
    });
    const KOR = { correctsInvoiceId: 'orig-1' };

    it('states only the dates entered on its own lines', async () => {
      const xml = await buildDated(['2026-08-31', undefined], KOR);

      expect(extractTag(xml, 'RodzajFaktury')).toBe('KOR');
      expect(lineSupplyDates(xml)).toEqual(['2026-08-31', undefined]);
      expect(xml).not.toMatch(/<P_6>/);
    });

    it('with one date on every line, states it in P_6', async () => {
      const xml = await buildDated(['2026-08-31', '2026-08-31'], KOR);

      expect(extractTag(xml, 'P_6')).toBe('2026-08-31');
      expect(xml).not.toMatch(/<P_6A>/);
    });

    it('with no dated line, states neither P_6 nor P_6A', async () => {
      expect(await buildDated([undefined], KOR)).not.toMatch(/<P_6/);
    });
  });
});
