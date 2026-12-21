/**
 * Non-Union One-Stop-Shop (Directive 2006/112/EC art. 358a to 369k): a seller established outside the
 * Union that registered for the scheme charges a consumer in the Union the VAT of the consumer's
 * Member State. Without the declaration, the same sale keeps the treatment the engine always gave a
 * seller with no VAT system: out of scope, buyer self-assesses.
 *
 * The seller here is a company of a country whose own system is a sales tax (the only such country
 * the catalog ships); every assertion reads the destination rates from the catalogs rather than
 * restating them, so a sourced rate change moves these tests with it.
 */
import { formatServerMessages } from '../messages/server-message';
import { defaultVatRateCatalog } from '../vat-rates/registry';
import { TrustFlagVatValidator } from './classification';
import {
  ForeignVatRateError,
  parseNonUnionOssMemberState,
  resolveInvoiceCrossBorderTax,
  UnsupportedOssDestinationError,
} from './resolve-invoice-tax';
import { determineLineTax, isNonUnionOssSupply } from './tax-engine';
import { defaultTaxSystemRegistry } from './tax-systems/registry';
import { DocumentLine, PartyTaxProfile, SupplyType } from './types';

const vat = new TrustFlagVatValidator();
const prof = (cc: string) => defaultTaxSystemRegistry.resolve(cc)!;

const SELLER_COUNTRY = 'US';
const IDENTIFICATION = 'IE';

function standardRateOf(cc: string): number {
  const sys = prof(cc).taxSystem;
  if (sys.kind === 'SALES_TAX' || sys.kind === 'NONE') throw new Error(`${cc} has no VAT system`);
  return sys.standardRate;
}

function seller(nonUnionOssMemberState?: string, country = SELLER_COUNTRY): PartyTaxProfile {
  return {
    legalName: 'Seller Inc',
    countryCode: country,
    role: 'B2B',
    identifiers: [],
    ...(nonUnionOssMemberState ? { nonUnionOssMemberState } : {}),
  };
}

function consumer(country: string): PartyTaxProfile {
  return { legalName: 'consumer', countryCode: country, role: 'B2C', identifiers: [] };
}

function business(country: string): PartyTaxProfile {
  return {
    legalName: 'business',
    countryCode: country,
    role: 'B2B',
    identifiers: [{ scheme: 'VAT', value: 'X', validated: true }],
  };
}

function line(supplyType: SupplyType, taxRateHint?: number): DocumentLine {
  return { id: 'l1', description: 'item', quantity: 1, unitNetMinor: 1000, supplyType, taxRateHint };
}

describe('tax engine: non-Union OSS', () => {
  it('a registered seller charges a Union consumer the line’s rate, in that Member State', () => {
    const t = determineLineTax(
      seller(IDENTIFICATION),
      consumer('FR'),
      line('SERVICES', 5.5),
      prof(SELLER_COUNTRY),
      vat,
      prof('FR'),
    );
    expect(t.components).toEqual([
      { taxSystem: 'VAT', name: 'VAT (OSS)', category: 'S', rate: 5.5, jurisdiction: 'FR' },
    ]);
    expect(t.reportingFlags).toEqual(['OSS']);
    expect(t.buyerSelfAssess).toBe(false);
    expect(t.mentions).toEqual([]);
  });

  it('with no rate on the line, applies the destination’s standard rate', () => {
    const t = determineLineTax(
      seller(IDENTIFICATION),
      consumer('DE'),
      line('DIGITAL'),
      prof(SELLER_COUNTRY),
      vat,
      prof('DE'),
    );
    expect(t.components[0].rate).toBe(standardRateOf('DE'));
    expect(t.components[0].jurisdiction).toBe('DE');
  });

  it('an unregistered seller keeps the out-of-scope treatment, buyer self-assessing', () => {
    const t = determineLineTax(
      seller(),
      consumer('FR'),
      line('SERVICES'),
      prof(SELLER_COUNTRY),
      vat,
      prof('FR'),
    );
    expect(t.components[0]).toMatchObject({ taxSystem: 'SALES_TAX', category: 'O', rate: 0 });
    expect(t.buyerSelfAssess).toBe(true);
    expect(t.mentions.map((m) => m.code)).toEqual(['IMPORT_SELF_ASSESS']);
  });

  it('a business buyer with a validated VAT number is outside the scheme: reverse charge, unchanged', () => {
    const t = determineLineTax(
      seller(IDENTIFICATION),
      business('FR'),
      line('SERVICES'),
      prof(SELLER_COUNTRY),
      vat,
      prof('FR'),
    );
    expect(t.components[0]).toMatchObject({ category: 'O', rate: 0 });
    expect(t.buyerSelfAssess).toBe(true);
    expect(t.reportingFlags).toEqual([]);
  });

  it('goods are not this scheme: a GOODS line keeps the export treatment', () => {
    const t = determineLineTax(
      seller(IDENTIFICATION),
      consumer('FR'),
      line('GOODS'),
      prof(SELLER_COUNTRY),
      vat,
      prof('FR'),
    );
    expect(t.components[0]).toMatchObject({ taxSystem: 'SALES_TAX', category: 'O', rate: 0 });
  });

  it('is decided by the declaration and the unions, never by the seller’s country', () => {
    // A declaration naming a country outside the Union declares nothing.
    expect(isNonUnionOssSupply(seller(SELLER_COUNTRY), consumer('FR'), 'SERVICES')).toBe(false);
    // A seller established inside the Union is not a non-Union seller, whatever it stored.
    expect(isNonUnionOssSupply(seller(IDENTIFICATION, 'DE'), consumer('FR'), 'SERVICES')).toBe(false);
    // A consumer outside the Union is not covered.
    expect(isNonUnionOssSupply(seller(IDENTIFICATION), consumer('DZ'), 'SERVICES')).toBe(false);
    // Any consumer in the Union is, including one in the Member State of identification itself.
    expect(isNonUnionOssSupply(seller(IDENTIFICATION), consumer(IDENTIFICATION), 'SERVICES')).toBe(true);
    expect(isNonUnionOssSupply(seller(IDENTIFICATION.toLowerCase()), consumer('PL'), 'SERVICES')).toBe(true);
  });
});

describe('parseNonUnionOssMemberState', () => {
  it('keeps a Member State code, normalized, and reads anything else as not registered', () => {
    expect(parseNonUnionOssMemberState(' ie ')).toBe('IE');
    expect(parseNonUnionOssMemberState(SELLER_COUNTRY)).toBeUndefined();
    expect(parseNonUnionOssMemberState('')).toBeUndefined();
    expect(parseNonUnionOssMemberState(null)).toBeUndefined();
    expect(parseNonUnionOssMemberState(undefined)).toBeUndefined();
    expect(parseNonUnionOssMemberState('EU')).toBeUndefined();
  });
});

describe('resolveInvoiceCrossBorderTax: non-Union OSS', () => {
  function resolve(buyerCountry: string, lines: Record<string, unknown>[], registered = true) {
    return resolveInvoiceCrossBorderTax({
      seller: {
        countryCode: SELLER_COUNTRY,
        ...(registered ? { nonUnionOssMemberState: IDENTIFICATION } : {}),
      },
      buyer: { countryCode: buyerCountry },
      data: { issueDate: '2026-12-01', currency: 'EUR', lines },
    });
  }

  function rows(result: ReturnType<typeof resolve>) {
    return result.data.lines as Record<string, unknown>[];
  }

  const reducedOf = (cc: string) => {
    const rates = defaultVatRateCatalog.ratesFor(cc).filter((r) => r.rate > 0 && r.rate < standardRateOf(cc));
    if (rates.length === 0) throw new Error(`${cc} catalog has no reduced rate`);
    return rates[0];
  };

  it('charges the caller’s rate, given as a percentage or as a catalog id of the buyer’s country', () => {
    const reduced = reducedOf('DE');
    const result = resolve('DE', [
      { supplyType: 'SERVICES', vatRate: String(standardRateOf('DE')) },
      { supplyType: 'SERVICES', vatRate: reduced.id },
      { supplyType: 'SERVICES', vatRate: standardRateOf('DE') },
    ]);
    expect(result.crossBorder).toBe(true);
    expect(rows(result).map((r) => [r.vatRate, r.__crossBorderCategory])).toEqual([
      [String(standardRateOf('DE')), 'S'],
      [String(reduced.rate), 'S'],
      [String(standardRateOf('DE')), 'S'],
    ]);
    expect(result.data.__crossBorderMentions).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('refuses a rate the buyer’s country does not have', () => {
    const notARate = Math.max(...defaultVatRateCatalog.ratesFor('DE').map((r) => r.rate)) + 1;
    expect(() => resolve('DE', [{ supplyType: 'SERVICES', vatRate: String(notARate) }])).toThrow(
      ForeignVatRateError,
    );
  });

  it('a line with no rate gets the destination’s standard rate, and says so', () => {
    const result = resolve('PL', [{ supplyType: 'SERVICES' }]);
    expect(rows(result)[0].vatRate).toBe(String(standardRateOf('PL')));
    const text = formatServerMessages(result.warnings).join('\n');
    expect(text).toContain('non-Union One-Stop-Shop');
    expect(text).toContain(`(${standardRateOf('PL')}%)`);
  });

  it('a Member State with no catalog takes the caller’s percentage as given', () => {
    expect(defaultVatRateCatalog.has('NL')).toBe(false);
    const result = resolve('NL', [{ supplyType: 'SERVICES', vatRate: '21' }]);
    expect(rows(result)[0]).toMatchObject({ vatRate: '21', __crossBorderCategory: 'S' });
  });

  it('a Member State with no catalog and no rate on the line is refused, never guessed', () => {
    expect(defaultTaxSystemRegistry.resolve('NL')).toBeUndefined();
    expect(() => resolve('NL', [{ supplyType: 'SERVICES' }])).toThrow(UnsupportedOssDestinationError);
    expect(() => resolve('NL', [{ supplyType: 'SERVICES', vatRate: 'standard' }])).toThrow(
      ForeignVatRateError,
    );
  });

  it('a line with no supply type is a service, as everywhere else on the cross-border path', () => {
    const result = resolve('FR', [{ vatRate: String(standardRateOf('FR')) }]);
    expect(rows(result)[0]).toMatchObject({
      vatRate: String(standardRateOf('FR')),
      __crossBorderCategory: 'S',
    });
  });

  it('an unregistered seller is unchanged: out of scope, 0%', () => {
    const result = resolve('DE', [{ supplyType: 'SERVICES', vatRate: '19' }], false);
    expect(rows(result)[0]).toMatchObject({ vatRate: '0', __crossBorderCategory: 'O' });
  });
});
