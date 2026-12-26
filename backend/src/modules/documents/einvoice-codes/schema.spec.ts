import { assertValidEinvoiceCodes, CountryEinvoiceCodesFile, InvalidEinvoiceCodesError } from './schema';

const provenance = { kind: 'unverified' as const, resolutionNote: 'test fixture' };

function file(overrides: Partial<CountryEinvoiceCodesFile> = {}): CountryEinvoiceCodesFile {
  return {
    countryCode: 'XX',
    exemptionCodes: [
      { code: 'A', legalReference: 'Ref A', appliesTo: { vatRateIds: ['xx-exempt'] }, provenance },
      { code: 'B', legalReference: 'Ref B', provenance },
    ],
    taxRegimeCodes: [{ taxScheme: 'STANDARD', code: 'R1', provenance }],
    recipientCodes: { withoutCode: '0', establishedAbroad: 'X', provenance },
    ...overrides,
  };
}

describe('einvoice-codes schema', () => {
  it('accepts a well-formed file, codes without appliesTo included', () => {
    expect(() => assertValidEinvoiceCodes(file(), 'xx.json')).not.toThrow();
  });

  it('refuses a selector value claimed by two codes, since the code a line gets would depend on file order', () => {
    const exemptionCodes = [
      { code: 'A', legalReference: 'Ref A', appliesTo: { vatRateIds: ['xx-exempt'] }, provenance },
      { code: 'B', legalReference: 'Ref B', appliesTo: { vatRateIds: ['xx-exempt'] }, provenance },
    ];
    expect(() => assertValidEinvoiceCodes(file({ exemptionCodes }), 'xx.json')).toThrow(
      InvalidEinvoiceCodesError,
    );
  });

  it('refuses a file with no code for the ordinary scheme, which every seller without an exemption needs', () => {
    const taxRegimeCodes = [{ taxScheme: 'FRANCHISE_BASE' as const, code: 'R2', provenance }];
    expect(() => assertValidEinvoiceCodes(file({ taxRegimeCodes }), 'xx.json')).toThrow(/STANDARD/);
  });

  it('refuses a line management data entry naming a reason that does not select its code', () => {
    const exemptionCodes = [
      {
        code: 'A',
        legalReference: 'Ref A',
        appliesTo: { exemptionReasons: ['VATEX-EU-AE'] },
        lineManagementData: [{ type: 'T', exemptionReasons: ['VATEX-EU-O'], provenance }],
        provenance,
      },
    ];
    expect(() => assertValidEinvoiceCodes(file({ exemptionCodes }), 'xx.json')).toThrow(/VATEX-EU-O/);
  });

  it('accepts a line management data entry scoped to one of its code reasons', () => {
    const exemptionCodes = [
      {
        code: 'A',
        legalReference: 'Ref A',
        appliesTo: { exemptionReasons: ['VATEX-EU-AE', 'VATEX-EU-O'] },
        lineManagementData: [{ type: 'T', exemptionReasons: ['VATEX-EU-AE'], provenance }],
        provenance,
      },
    ];
    expect(() => assertValidEinvoiceCodes(file({ exemptionCodes }), 'xx.json')).not.toThrow();
  });

  it.each([
    ['2027-13-01', 'Ref C'],
    ['2027-01-01', ''],
  ])('refuses a successor reference starting %s and reading "%s"', (from, legalReference) => {
    const exemptionCodes = [
      { code: 'A', legalReference: 'Ref A', successor: { from, legalReference, provenance }, provenance },
    ];
    expect(() => assertValidEinvoiceCodes(file({ exemptionCodes }), 'xx.json')).toThrow(
      InvalidEinvoiceCodesError,
    );
  });
});
