import { buyerEstablishmentOf, invoiceSupplyTypes, printedPartyIdentifiers } from './printed-identifiers';

const seller = {
  countryCode: 'FR',
  vatRegime: 'STANDARD' as const,
  identifiers: [{ scheme: 'LEGAL_ID', value: '732829320' }],
};

/** Under the franchise en base only the intra-EU rule can ask this seller for a VAT number. */
const franchiseSeller = { ...seller, vatRegime: 'FRANCHISE_BASE' as const };

function buyer(vatRegistered: boolean | undefined) {
  return {
    countryCode: 'DE',
    type: 'COMPANY' as const,
    vatRegistered,
    identifiers: [],
  };
}

function buyerSchemes(vatRegistered: boolean | undefined): string[] {
  const printed = printedPartyIdentifiers({
    seller,
    buyer: buyer(vatRegistered),
    includeMissingRequired: true,
  });
  return printed.buyer.map((identifier) => identifier.scheme);
}

function sellerSchemes(vatRegistered: boolean | undefined): string[] {
  const printed = printedPartyIdentifiers({
    seller: franchiseSeller,
    buyer: buyer(vatRegistered),
    includeMissingRequired: true,
  });
  return printed.seller.map((identifier) => identifier.scheme);
}

describe('the buyerVatRegistered axis', () => {
  it('asks a VAT-registered business buyer in another member state for its VAT number', () => {
    expect(buyerSchemes(true)).toContain('VAT');
    expect(sellerSchemes(true)).toContain('VAT');
  });

  it('asks a non-VAT-registered business buyer in another member state for no VAT number', () => {
    expect(buyerSchemes(false)).not.toContain('VAT');
    expect(sellerSchemes(false)).not.toContain('VAT');
  });

  it('treats an absent answer as not VAT-registered rather than matching the rule', () => {
    expect(buyerSchemes(undefined)).not.toContain('VAT');
    expect(sellerSchemes(undefined)).not.toContain('VAT');
  });

  it('leaves a domestic business buyer its SIREN whether it is VAT-registered or not', () => {
    const domestic = printedPartyIdentifiers({
      seller,
      buyer: { countryCode: 'FR', type: 'COMPANY', vatRegistered: false, identifiers: [] },
      includeMissingRequired: true,
    });

    expect(domestic.buyer.map((identifier) => identifier.scheme)).toEqual(['LEGAL_ID']);
  });
});

describe('where the buyer is established, seen from the seller', () => {
  it('reads a buyer in the seller country as domestic', () => {
    expect(buyerEstablishmentOf('FR', 'FR')).toBe('DOMESTIC');
  });

  it('reads a buyer in another member state of the seller tax union as another union member', () => {
    expect(buyerEstablishmentOf('FR', 'DE')).toBe('OTHER_UNION_MEMBER');
  });

  it('reads a buyer outside the seller tax union as non-union, instead of leaving it unknown', () => {
    expect(buyerEstablishmentOf('FR', 'US')).toBe('NON_UNION');
  });

  it('leaves the establishment unknown when either country is missing', () => {
    expect(buyerEstablishmentOf('FR', undefined)).toBeUndefined();
    expect(buyerEstablishmentOf(undefined, 'DE')).toBeUndefined();
  });

  it('asks a buyer outside the union for exactly what it was asked before NON_UNION existed', () => {
    const printed = printedPartyIdentifiers({
      seller,
      buyer: { countryCode: 'US', type: 'COMPANY', vatRegistered: true, identifiers: [] },
      includeMissingRequired: true,
    });

    expect(printed.seller.map((identifier) => identifier.scheme)).toEqual(['LEGAL_ID', 'VAT']);
    expect(printed.buyer).toEqual([]);
  });
});

describe('the VAT numbers a German invoice to another member state needs', () => {
  function asked(vatRegime: 'STANDARD' | 'FRANCHISE_BASE', supplyTypes: ('GOODS' | 'SERVICES')[]) {
    const printed = printedPartyIdentifiers({
      seller: { countryCode: 'DE', vatRegime, identifiers: [] },
      buyer: { countryCode: 'FR', type: 'COMPANY', vatRegistered: true, identifiers: [] },
      supplyTypes,
      includeMissingRequired: true,
    });
    return {
      seller: printed.seller.map((identifier) => identifier.scheme),
      buyer: printed.buyer.map((identifier) => identifier.scheme),
    };
  }

  it('asks a regular seller for both, goods or services', () => {
    expect(asked('STANDARD', ['GOODS'])).toEqual({ seller: ['VAT'], buyer: ['VAT'] });
    expect(asked('STANDARD', ['SERVICES'])).toEqual({ seller: ['VAT'], buyer: ['VAT'] });
  });

  it('asks a small business selling goods for neither', () => {
    expect(asked('FRANCHISE_BASE', ['GOODS'])).toEqual({ seller: [], buyer: [] });
  });

  it('still asks a small business for both once a line is a service', () => {
    expect(asked('FRANCHISE_BASE', ['GOODS', 'SERVICES'])).toEqual({ seller: ['VAT'], buyer: ['VAT'] });
  });

  it('reads a line that declares nothing as a service', () => {
    expect(invoiceSupplyTypes({ lines: [{}, { supplyType: 'GOODS' }] })).toEqual(['SERVICES', 'GOODS']);
  });
});

describe('the VAT numbers a Dutch KOR seller needs for a business in another member state', () => {
  function asked(supplyTypes: ('GOODS' | 'SERVICES')[], vatRegistered = true) {
    const printed = printedPartyIdentifiers({
      seller: { countryCode: 'NL', vatRegime: 'FRANCHISE_BASE', identifiers: [] },
      buyer: { countryCode: 'DE', type: 'COMPANY', vatRegistered, identifiers: [] },
      supplyTypes,
      includeMissingRequired: true,
    });
    return {
      seller: printed.seller.map((identifier) => identifier.scheme).filter((scheme) => scheme === 'VAT'),
      buyer: printed.buyer.map((identifier) => identifier.scheme),
    };
  }

  it('asks for both once a line is a service, which the KOR does not cover', () => {
    expect(asked(['SERVICES'])).toEqual({ seller: ['VAT'], buyer: ['VAT'] });
  });

  it('does not ask the seller for one when selling goods', () => {
    expect(asked(['GOODS'])).toEqual({ seller: [], buyer: ['VAT'] });
  });

  it('asks neither for a buyer who is not VAT registered', () => {
    expect(asked(['SERVICES'], false)).toEqual({ seller: [], buyer: [] });
  });
});
