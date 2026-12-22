/**
 * CARRIED OVER, adapted and QUANTIFIED, from `compliance/engine/tax-engine.spec.ts` (git tag
 * `avant-refonte-documents`) — the rest of the pure engine's coverage, beyond the ten cases in
 * `tax-matrix.spec.ts`: French domestic, intra-EU border-crossing (B2B validated/not validated),
 * export outside the EU, US sales tax, and document-level aggregation. The OSS branch "FR→DE, DE has
 * no full profile yet" (second-to-last block) is a test of the PURE ENGINE — it exercises the
 * reference's own historic fallback when `buyerProfile` is absent, a path `resolve-invoice-tax.ts`
 * (the wiring layer, tested separately) deliberately prevents from being reached in production — see
 * this file's own header for why this fallback remains correct to test here, without ever being
 * executed by the real send flow.
 *
 * Re-anchored by the 5-country prune (2026-09-10): `tax-systems/data/
 * us.json` was removed along with every country outside FR/PL/IT/PT/DE, so `defaultTaxSystemRegistry.
 * resolve('US')` no longer resolves. The "United States sales tax" describe block below tests
 * GENERIC, data-driven SALES_TAX dispatch in `tax-engine.ts#salesTax` (never a US-specific branch),
 * so it is re-anchored on a hand-built synthetic profile (`usSalesTaxProfile`) instead of the removed
 * registry entry — this keeps the exact same mechanical coverage (nexus/no-nexus, cross-border
 * export) without depending on any shipped country file. The two FR→US export tests above it don't
 * read `buyerProfile` at all on this code path (`determineLineTax`'s own "buyer outside the union"
 * branch only reads the buyer's `countryCode`) — their now-stale `prof('US')` sixth argument is
 * simply dropped rather than replaced.
 *
 * APPENDED (2026-09-13) — the "localized reverse-charge / intra-Community wording" describe block,
 * plus one test each in the domestic-VAT and export-out-of-the-EU blocks above, cover
 * each country's `localizedMentions` data: a member state whose OWN statute names the exact wording an
 * invoice must carry (PT/IT/PL/DE) gets that text instead of the generic Directive-citing one, and a
 * country with no entry (FR, for this situation) is proven unchanged even though the situation itself
 * now has overrides for other countries, see `countries/data/<cc>.json` for the sourcing.
 */
import { CountryTaxSystemProfile, DocumentLine, PartyTaxProfile, SupplyType, TaxScheme } from './types';
import { defaultTaxSystemRegistry } from './tax-systems/registry';
import { TrustFlagVatValidator } from './classification';
import { determineLineTax, determineTax } from './tax-engine';

const vat = new TrustFlagVatValidator();
const prof = (cc: string) => defaultTaxSystemRegistry.resolve(cc);

const usSalesTaxProfile: CountryTaxSystemProfile = {
  countryCode: 'US',
  taxSystem: { kind: 'SALES_TAX', stateRates: { CA: 7.25 }, nexusSubdivisions: ['CA'] },
};

type VatMode = 'valid' | 'invalid' | 'unchecked' | 'none';

function party(
  country: string,
  role: PartyTaxProfile['role'],
  o: { scheme?: TaxScheme; state?: string; vat?: VatMode } = {},
): PartyTaxProfile {
  const mode: VatMode = o.vat ?? (role === 'B2B' ? 'valid' : 'none');
  const identifiers =
    mode === 'none'
      ? []
      : [
          {
            scheme: 'VAT',
            value: `${country}123456789`,
            validated: mode === 'valid' ? true : mode === 'invalid' ? false : undefined,
          },
        ];
  return {
    legalName: `${country} Co`,
    countryCode: country,
    role,
    identifiers,
    taxScheme: o.scheme,
    address: o.state
      ? { line1: '1 St', postalCode: '00000', city: 'City', subdivision: o.state, countryCode: country }
      : undefined,
  };
}

function line(supplyType: SupplyType, o: { id?: string; rate?: number } = {}): DocumentLine {
  return {
    id: o.id ?? 'l1',
    description: 'item',
    quantity: 1,
    unitNetMinor: 10000,
    supplyType,
    taxRateHint: o.rate,
  };
}

describe('TaxEngine — domestic VAT (France)', () => {
  it('FR→FR B2B services: standard VAT 20%, category S, seller-jurisdiction, no self-assess', () => {
    const t = determineLineTax(
      party('FR', 'B2B'),
      party('FR', 'B2B'),
      line('SERVICES'),
      prof('FR')!,
      vat,
      prof('FR'),
    );
    expect(t.components[0].category).toBe('S');
    expect(t.components[0].rate).toBe(20);
    expect(t.components[0].jurisdiction).toBe('FR');
    expect(t.buyerSelfAssess).toBe(false);
  });

  it('FR→FR franchise en base (293 B): exempt, 0%, legal mention art. 293 B du CGI', () => {
    const supplier = party('FR', 'B2B', { scheme: 'FRANCHISE_BASE' });
    const t = determineLineTax(supplier, party('FR', 'B2C'), line('SERVICES'), prof('FR')!, vat, prof('FR'));
    expect(t.components[0].category).toBe('E');
    expect(t.components[0].rate).toBe(0);
    expect(t.mentions.map((m) => m.code)).toContain('FR_293B');
    expect(t.mentions.map((m) => m.text)).toContain('TVA non applicable, art. 293 B du CGI');
  });

  it('PT→PT small-business exemption: exempt, 0%, the CIVA art. 57.º n.º 2 wording, never the generic FR/EN one', () => {
    const supplier = party('PT', 'B2B', { scheme: 'FRANCHISE_BASE' });
    const t = determineLineTax(supplier, party('PT', 'B2C'), line('SERVICES'), prof('PT')!, vat, prof('PT'));
    expect(t.components[0].category).toBe('E');
    expect(t.components[0].rate).toBe(0);
    expect(t.mentions.map((m) => m.code)).toContain('PT_REGIME_ISENCAO');
    expect(t.mentions.map((m) => m.text)).toContain('IVA - regime de isenção');
  });

  it('DE→DE small-business exemption: exempt, 0%, the § 19 UStG mention', () => {
    const supplier = party('DE', 'B2B', { scheme: 'FRANCHISE_BASE' });
    const t = determineLineTax(supplier, party('DE', 'B2C'), line('SERVICES'), prof('DE')!, vat, prof('DE'));
    expect(t.components[0].category).toBe('E');
    expect(t.components[0].rate).toBe(0);
    expect(t.mentions.map((m) => m.code)).toContain('DE_KLEINUNTERNEHMER');
    expect(t.mentions.map((m) => m.text)).toContain(
      'Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG',
    );
  });

  it('DE→FR goods from a small business: its own exemption, never an intra-Community supply', () => {
    const supplier = party('DE', 'B2B', { scheme: 'FRANCHISE_BASE' });
    const t = determineLineTax(supplier, party('FR', 'B2B'), line('GOODS'), prof('DE')!, vat, prof('FR'));
    expect(t.components[0].category).toBe('E');
    expect(t.reportingFlags).toEqual([]);
    expect(t.mentions.map((m) => m.code)).toEqual(['DE_KLEINUNTERNEHMER']);
  });

  it('DE→FR services from a small business stay under reverse charge', () => {
    const supplier = party('DE', 'B2B', { scheme: 'FRANCHISE_BASE' });
    const t = determineLineTax(supplier, party('FR', 'B2B'), line('SERVICES'), prof('DE')!, vat, prof('FR'));
    expect(t.components[0].category).toBe('AE');
  });

  it(
    'PL→PL small-business exemption: exempt, 0%, the GENERIC mention — ustawa o VAT art. 106e pkt 18 ' +
      'names a wording for REVERSE CHARGE only, not for this franchise scheme, so Poland has no entry ' +
      'here and this stays untouched by the new per-country reverse-charge table below',
    () => {
      const supplier = party('PL', 'B2B', { scheme: 'FRANCHISE_BASE' });
      const t = determineLineTax(
        supplier,
        party('PL', 'B2C'),
        line('SERVICES'),
        prof('PL')!,
        vat,
        prof('PL'),
      );
      expect(t.components[0].category).toBe('E');
      expect(t.components[0].rate).toBe(0);
      expect(t.mentions.map((m) => m.code)).toContain('FRANCHISE');
      expect(t.mentions.map((m) => m.text)).toContain('VAT exempt — small business scheme');
    },
  );

  it('uses a reduced-rate hint (5.5%) when the line declared one', () => {
    const t = determineLineTax(
      party('FR', 'B2C'),
      party('FR', 'B2C'),
      line('GOODS', { rate: 5.5 }),
      prof('FR')!,
      vat,
      prof('FR'),
    );
    expect(t.components[0].rate).toBe(5.5);
  });
});

describe('TaxEngine — cross-border within the EU', () => {
  it('FR→IT B2B services (valid VAT): reverse charge, 0%, category AE, jurisdiction IT, EC Sales List, art. 196', () => {
    const t = determineLineTax(
      party('FR', 'B2B'),
      party('IT', 'B2B', { vat: 'valid' }),
      line('SERVICES'),
      prof('FR')!,
      vat,
    );
    expect(t.components[0].category).toBe('AE');
    expect(t.components[0].rate).toBe(0);
    expect(t.components[0].jurisdiction).toBe('IT');
    expect(t.buyerSelfAssess).toBe(true);
    expect(t.reportingFlags).toContain('EC_SALES_LIST');
    expect(t.mentions.map((m) => m.code)).toContain('REVERSE_CHARGE');
    expect(t.mentions.map((m) => m.text)).toContain(
      'Autoliquidation / Reverse charge — Art. 196 Directive 2006/112/EC',
    );
  });

  it('FR→IT B2B goods (valid VAT): intra-Community supply, 0%, category K, art. 138', () => {
    const t = determineLineTax(
      party('FR', 'B2B'),
      party('IT', 'B2B', { vat: 'valid' }),
      line('GOODS'),
      prof('FR')!,
      vat,
    );
    expect(t.components[0].category).toBe('K');
    expect(t.components[0].rate).toBe(0);
    expect(t.reportingFlags).toEqual(expect.arrayContaining(['EC_SALES_LIST', 'INTRASTAT']));
    expect(t.mentions.map((m) => m.text)).toContain(
      'Intra-Community supply — Art. 138 Directive 2006/112/EC',
    );
  });

  it('FR→IT B2B services with UNVALIDATED VAT: safe default charges 20% domestic VAT, category S', () => {
    const t = determineLineTax(
      party('FR', 'B2B'),
      party('IT', 'B2B', { vat: 'invalid' }),
      line('SERVICES'),
      prof('FR')!,
      vat,
    );
    expect(t.components[0].category).toBe('S');
    expect(t.components[0].rate).toBe(20);
    expect(t.buyerSelfAssess).toBe(false);
  });
});

describe('TaxEngine — localized reverse-charge / intra-Community wording (per-country prescribed text)', () => {
  it(
    'PT→FR B2B services (valid VAT): reverse charge carries the CIVA art. 36.º n.º 13 wording, ' +
      "'IVA - autoliquidação' — not the generic Directive text",
    () => {
      const t = determineLineTax(
        party('PT', 'B2B'),
        party('FR', 'B2B', { vat: 'valid' }),
        line('SERVICES'),
        prof('PT')!,
        vat,
      );
      expect(t.components[0].category).toBe('AE');
      expect(t.mentions.map((m) => m.code)).toContain('PT_IVA_AUTOLIQUIDACAO');
      expect(t.mentions.map((m) => m.text)).toContain('IVA - autoliquidação');
      expect(t.mentions.map((m) => m.code)).not.toContain('REVERSE_CHARGE');
    },
  );

  it(
    'IT→FR B2B services (valid VAT): reverse charge carries the DPR 633/1972 art. 21 co. 6-bis lett. ' +
      "a) wording, 'inversione contabile'",
    () => {
      const t = determineLineTax(
        party('IT', 'B2B'),
        party('FR', 'B2B', { vat: 'valid' }),
        line('SERVICES'),
        prof('IT')!,
        vat,
      );
      expect(t.components[0].category).toBe('AE');
      expect(t.mentions.map((m) => m.code)).toContain('IT_INVERSIONE_CONTABILE');
      expect(t.mentions.map((m) => m.text)).toContain('inversione contabile');
    },
  );

  it(
    'IT→FR B2B goods (valid VAT): intra-Community supply carries the D.L. 331/1993 art. 46 co. 2 ' +
      "wording, 'operazione non imponibile', under its OWN code (not the export one, even though the " +
      'text happens to match)',
    () => {
      const t = determineLineTax(
        party('IT', 'B2B'),
        party('FR', 'B2B', { vat: 'valid' }),
        line('GOODS'),
        prof('IT')!,
        vat,
      );
      expect(t.components[0].category).toBe('K');
      expect(t.mentions.map((m) => m.code)).toContain('IT_OPERAZIONE_NON_IMPONIBILE_ICS');
      expect(t.mentions.map((m) => m.text)).toContain('operazione non imponibile');
      expect(t.mentions.map((m) => m.code)).not.toContain('IT_OPERAZIONE_NON_IMPONIBILE_EXPORT');
    },
  );

  it(
    'PL→FR B2B services (valid VAT): reverse charge carries the ustawa o VAT art. 106e ust. 1 pkt 18 ' +
      "wording, 'odwrotne obciążenie'",
    () => {
      const t = determineLineTax(
        party('PL', 'B2B'),
        party('FR', 'B2B', { vat: 'valid' }),
        line('SERVICES'),
        prof('PL')!,
        vat,
      );
      expect(t.components[0].category).toBe('AE');
      expect(t.mentions.map((m) => m.code)).toContain('PL_ODWROTNE_OBCIAZENIE');
      expect(t.mentions.map((m) => m.text)).toContain('odwrotne obciążenie');
    },
  );

  it(
    'DE→FR B2B services (valid VAT): reverse charge carries the UStG § 14a Abs. 1 wording, ' +
      "'Steuerschuldnerschaft des Leistungsempfängers' — NOT the generic mention, unlike DE's own " +
      'franchise case above (§ 14 Abs. 4 Nr. 8 prescribes no wording for that one)',
    () => {
      const t = determineLineTax(
        party('DE', 'B2B'),
        party('FR', 'B2B', { vat: 'valid' }),
        line('SERVICES'),
        prof('DE')!,
        vat,
      );
      expect(t.components[0].category).toBe('AE');
      expect(t.mentions.map((m) => m.code)).toContain('DE_STEUERSCHULDNERSCHAFT');
      expect(t.mentions.map((m) => m.text)).toContain('Steuerschuldnerschaft des Leistungsempfängers');
    },
  );

  it(
    'FR→IT B2B services (valid VAT) still gets the GENERIC reverse-charge mention — proves a country ' +
      'with no entry in the new per-country table is byte-for-byte unaffected by it, even though this ' +
      'exact situation now HAS overrides for other countries (PT/IT/PL/DE above)',
    () => {
      const t = determineLineTax(
        party('FR', 'B2B'),
        party('IT', 'B2B', { vat: 'valid' }),
        line('SERVICES'),
        prof('FR')!,
        vat,
      );
      expect(t.mentions.map((m) => m.code)).toContain('REVERSE_CHARGE');
      expect(t.mentions.map((m) => m.text)).toContain(
        'Autoliquidation / Reverse charge — Art. 196 Directive 2006/112/EC',
      );
    },
  );
});

describe('TaxEngine — export out of the EU (FR→US)', () => {
  it('FR→US B2B services: outside scope (0%, category O), buyer self-assesses, art. hors-champ', () => {
    const t = determineLineTax(party('FR', 'B2B'), party('US', 'B2B'), line('SERVICES'), prof('FR')!, vat);
    expect(t.components[0].category).toBe('O');
    expect(t.components[0].rate).toBe(0);
    expect(t.buyerSelfAssess).toBe(true);
    expect(t.mentions.map((m) => m.text)).toContain(
      'VAT not applicable — supply outside the scope of EU VAT',
    );
  });

  it('FR→US goods: export, zero-rated (0%, category G), customs export, art. 146', () => {
    const t = determineLineTax(party('FR', 'B2B'), party('US', 'B2B'), line('GOODS'), prof('FR')!, vat);
    expect(t.components[0].category).toBe('G');
    expect(t.components[0].rate).toBe(0);
    expect(t.reportingFlags).toContain('CUSTOMS_EXPORT');
    expect(t.mentions.map((m) => m.text)).toContain('Export — zero-rated, Art. 146 Directive 2006/112/EC');
  });

  it(
    'IT→US goods: export carries the DPR 633/1972 art. 21 co. 6 lett. b) wording, ' +
      "'operazione non imponibile' — a DIFFERENT statute from the intra-Community case above, even " +
      'though the two share identical wording, so this must carry its OWN, EXPORT-specific code',
    () => {
      const t = determineLineTax(party('IT', 'B2B'), party('US', 'B2B'), line('GOODS'), prof('IT')!, vat);
      expect(t.components[0].category).toBe('G');
      expect(t.mentions.map((m) => m.code)).toContain('IT_OPERAZIONE_NON_IMPONIBILE_EXPORT');
      expect(t.mentions.map((m) => m.text)).toContain('operazione non imponibile');
      expect(t.mentions.map((m) => m.code)).not.toContain('IT_OPERAZIONE_NON_IMPONIBILE_ICS');
    },
  );
});

describe('TaxEngine — United States sales tax (no VAT)', () => {
  it('US→FR B2B services: no US tax on export (0%), FR buyer self-assesses import VAT', () => {
    const t = determineLineTax(
      party('US', 'B2B', { state: 'CA' }),
      party('FR', 'B2B'),
      line('SERVICES'),
      usSalesTaxProfile,
      vat,
      prof('FR'),
    );
    expect(t.components[0].taxSystem).toBe('SALES_TAX');
    expect(t.components[0].category).toBe('O');
    expect(t.components[0].rate).toBe(0);
    expect(t.buyerSelfAssess).toBe(true);
    expect(t.mentions.map((m) => m.code)).toContain('IMPORT_SELF_ASSESS');
  });

  it('US→US domestic with nexus (CA): destination state rate 7.25% applied, category S', () => {
    const t = determineLineTax(
      party('US', 'B2B'),
      party('US', 'B2B', { state: 'CA' }),
      line('GOODS'),
      usSalesTaxProfile,
      vat,
      usSalesTaxProfile,
    );
    expect(t.components[0].taxSystem).toBe('SALES_TAX');
    expect(t.components[0].category).toBe('S');
    expect(t.components[0].rate).toBe(7.25);
    expect(t.components[0].subdivision).toBe('CA');
  });

  it('US→US domestic without nexus (OR): no tax collected (0%, category O), use-tax note', () => {
    const t = determineLineTax(
      party('US', 'B2B'),
      party('US', 'B2B', { state: 'OR' }),
      line('GOODS'),
      usSalesTaxProfile,
      vat,
      usSalesTaxProfile,
    );
    expect(t.components[0].category).toBe('O');
    expect(t.components[0].rate).toBe(0);
    expect(t.mentions.map((m) => m.code)).toContain('US_NO_NEXUS');
  });

  // Issue #1158: exemption certificates, typed rates, and the seller's own state as nexus.
  const statesOnly: CountryTaxSystemProfile = {
    countryCode: 'US',
    taxSystem: { kind: 'SALES_TAX', stateRates: { CA: 7.25, TX: 6.25, OR: 0 } },
  };

  it('US→US, buyer holds an exemption certificate: 0%, category E, the number printed as reason and mention', () => {
    const buyer = { ...party('US', 'B2B', { state: 'CA' }), taxExemptionCertificate: 'SR-123' };
    const t = determineLineTax(
      party('US', 'B2B', { state: 'CA' }),
      buyer,
      line('GOODS', { rate: 8.5 }),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(t.components[0].category).toBe('E');
    expect(t.components[0].rate).toBe(0);
    expect(t.components[0].reason).toBe('Exempt from sales tax: exemption certificate SR-123');
    expect(t.mentions).toEqual([
      { code: 'SALES_TAX_EXEMPT', text: 'Exempt from sales tax: exemption certificate SR-123' },
    ]);
  });

  it('US→US, a rate typed on the line wins over the state base rate (combined state + local rate)', () => {
    const t = determineLineTax(
      party('US', 'B2B', { state: 'CA' }),
      party('US', 'B2B', { state: 'CA' }),
      line('GOODS', { rate: 9.5 }),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(t.components[0].category).toBe('S');
    expect(t.components[0].rate).toBe(9.5);
    expect(t.components[0].subdivision).toBe('CA');
  });

  it('US→US, a typed 0% is a non-taxable item: category E with a reason, never a silent O', () => {
    const t = determineLineTax(
      party('US', 'B2B', { state: 'TX' }),
      party('US', 'B2B', { state: 'TX' }),
      line('SERVICES', { rate: 0 }),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(t.components[0].category).toBe('E');
    expect(t.components[0].reason).toBe('Not subject to sales tax');
  });

  it("US→US, no rate typed: the seller's own state is nexus, so the buyer state's base rate applies", () => {
    const t = determineLineTax(
      party('US', 'B2B', { state: 'tx' }),
      party('US', 'B2B', { state: 'TX' }),
      line('GOODS'),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(t.components[0].category).toBe('S');
    expect(t.components[0].rate).toBe(6.25);
    expect(t.components[0].name).toBe('Sales Tax (TX)');
  });

  it('US→US, no rate typed, a combined local rate looked up for the buyer replaces the state base rate', () => {
    const t = determineLineTax(
      party('US', 'B2B', { state: 'TX' }),
      { ...party('US', 'B2B', { state: 'TX' }), localSalesTaxRate: 8.25 },
      line('GOODS'),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(t.components[0].category).toBe('S');
    expect(t.components[0].rate).toBe(8.25);
  });

  it('US→US, a typed rate and an exemption certificate both still win over a looked-up local rate', () => {
    const buyer = { ...party('US', 'B2B', { state: 'TX' }), localSalesTaxRate: 8.25 };
    const typed = determineLineTax(
      party('US', 'B2B', { state: 'TX' }),
      buyer,
      line('GOODS', { rate: 6.5 }),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(typed.components[0].rate).toBe(6.5);
    const exempt = determineLineTax(
      party('US', 'B2B', { state: 'TX' }),
      { ...buyer, taxExemptionCertificate: 'SR-9' },
      line('GOODS'),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(exempt.components[0].category).toBe('E');
    expect(exempt.components[0].rate).toBe(0);
  });

  it('US→US, no nexus in the buyer state: a looked-up local rate does not create one', () => {
    const t = determineLineTax(
      party('US', 'B2B', { state: 'TX' }),
      { ...party('US', 'B2B', { state: 'CA' }), localSalesTaxRate: 9.5 },
      line('GOODS'),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(t.components[0].category).toBe('O');
    expect(t.components[0].rate).toBe(0);
  });

  it('US→US, no rate typed, buyer in another state the data declares no nexus for: no tax, use-tax note', () => {
    const t = determineLineTax(
      party('US', 'B2B', { state: 'TX' }),
      party('US', 'B2B', { state: 'CA' }),
      line('GOODS'),
      statesOnly,
      vat,
      statesOnly,
    );
    expect(t.components[0].category).toBe('O');
    expect(t.mentions.map((m) => m.code)).toEqual(['US_NO_NEXUS']);
  });
});

describe('TaxEngine — document-level aggregation', () => {
  it('aggregates reporting flags and de-duplicates mentions across lines', () => {
    const result = determineTax(
      {
        supplier: party('FR', 'B2B'),
        buyer: party('IT', 'B2B', { vat: 'valid' }),
        lines: [line('SERVICES', { id: 'a' }), line('SERVICES', { id: 'b' })],
        issueDate: new Date('2027-01-15'),
        currency: 'EUR',
      },
      prof('FR')!,
      vat,
    );
    expect(result.lines).toHaveLength(2);
    expect(result.buyerSelfAssess).toBe(true);
    expect(result.reportingFlags).toEqual(['EC_SALES_LIST']);
    expect(result.mentions.filter((m) => m.code === 'REVERSE_CHARGE')).toHaveLength(1);
  });
});

describe('TaxEngine — intra-EU B2C distance sales (OSS) — PURE ENGINE fallback, never reached by the real send path', () => {
  // TWO pure-engine fallbacks at once, and BOTH are unreachable from a real send (see this file's own
  // header, and `resolve-invoice-tax.ts`'s four named blocks): the seller here declares no
  // `distanceSalesRegime`, which this engine still treats as DESTINATION exactly as it did before that
  // field existed, and DE has no profile, which makes `ossDestinationVat` fall back to FR's own rate.
  // Neither is a claim about what the product should do — the wiring refuses an undeclared regime
  // (`UndeclaredDistanceSalesRegimeError`) and an unknown destination (`UnsupportedOssDestinationError`)
  // before this function is ever called. What the product does when the seller DOES declare is
  // `distance-sales-regime.spec.ts`.
  it('FR→DE B2C goods: destination VAT via OSS falls back to the seller rate when DE has no profile', () => {
    const t = determineLineTax(party('FR', 'B2C'), party('DE', 'B2C'), line('GOODS'), prof('FR')!, vat);
    expect(t.components[0].category).toBe('S');
    expect(t.components[0].jurisdiction).toBe('DE');
    expect(t.reportingFlags).toContain('OSS');
    expect(t.buyerSelfAssess).toBe(false);
    // The reference's own historic fallback (destination unknown → seller's own standard rate) — kept
    // here, verbatim, as a property of the PURE engine only. `resolve-invoice-tax.ts` (the wiring)
    // never calls `determineLineTax` this way in production: see its own
    // "OSS destination unknown" guard, exercised by resolve-invoice-tax.spec.ts instead.
    expect(t.components[0].rate).toBe(20);
  });
});
