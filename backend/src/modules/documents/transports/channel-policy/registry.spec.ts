/**
 * The channel-policy mechanism itself — the "the country suggests its channel" requirement, PLUS
 * "a country file makes one mandatory" — read as DATA (this spec proves it, never a
 * hard-coded `if country === 'FR'` anywhere in the product code).
 */
import { assertValidChannelPolicyFact, InvalidChannelPolicyProvenanceError } from './schema';
import { ALL_CHANNEL_POLICY_FILES } from './data/all';
import { ChannelPolicyCatalog, defaultChannelPolicyCatalog } from './registry';

describe('channel policy files — loaded, not hard-coded', () => {
  it('FR mandates the "pdp" provider from 2026-09-01 for large, mid-size and VAT-group sellers, from 2027-09-01 for non-member SMEs and micro-enterprises', () => {
    expect(defaultChannelPolicyCatalog.factsFor('FR')).toEqual([
      expect.objectContaining({
        providerId: 'pdp',
        requirement: 'mandated',
        mandatedFrom: '2026-09-01',
        scope: expect.objectContaining({ seller: { sizeCategory: ['LARGE', 'MID'] } }),
        provenance: expect.objectContaining({ kind: 'legal' }),
      }),
      expect.objectContaining({
        providerId: 'pdp',
        requirement: 'mandated',
        mandatedFrom: '2026-09-01',
        scope: expect.objectContaining({ seller: { vatGroupMember: ['MEMBER'] } }),
        provenance: expect.objectContaining({ kind: 'legal' }),
      }),
      expect.objectContaining({
        providerId: 'pdp',
        requirement: 'mandated',
        mandatedFrom: '2027-09-01',
        scope: expect.objectContaining({
          seller: { sizeCategory: ['SME', 'MICRO'], vatGroupMember: ['NOT_MEMBER'] },
        }),
        provenance: expect.objectContaining({ kind: 'legal' }),
      }),
    ]);
  });

  it('PL suggests (never mandates) the "ksef" provider — a fact read from data/pl.json, now sourced to the real statute (art. 106ga ust. 1) even though it stays "suggested"', () => {
    expect(defaultChannelPolicyCatalog.factsFor('PL')).toEqual([
      expect.objectContaining({
        providerId: 'ksef',
        requirement: 'suggested',
        provenance: expect.objectContaining({ kind: 'legal' }),
      }),
    ]);
  });

  it('IT MANDATES the "sdi" provider from 2019-01-01 — a fact read from data/it.json, sourced to D.Lgs. 127/2015 art. 1 comma 3', () => {
    // Two facts for the one mandate: business buyers, and private buyers of a seller that is not a
    // health professional (D.L. 119/2018 art. 10-bis forbids the SdI for those invoices).
    const sdi = expect.objectContaining({
      providerId: 'sdi',
      requirement: 'mandated',
      mandatedFrom: '2019-01-01',
      provenance: expect.objectContaining({ kind: 'legal' }),
    });
    expect(defaultChannelPolicyCatalog.factsFor('IT')).toEqual([sdi, sdi]);
    expect(defaultChannelPolicyCatalog.factsFor('IT').map((fact) => fact.scope)).toEqual([
      { parties: 'domestic', buyerType: ['COMPANY'] },
      { parties: 'domestic', buyerType: ['INDIVIDUAL'], seller: { profession: ['OTHER'] } },
    ]);
  });

  // BE (suggested "peppol", REAL legal citation) and RO (mandated "anaf", the same unconditional
  // shape as FR's own mandate) were removed by the 5-country prune (2026-09-10)
  // along with their data/xx.json. FR and IT are now both "mandated" + "legal" (pinned above); PL
  // is "suggested" + "legal" (also pinned above, since primary text now grounds the KSeF entry too
  // — see that file's own `notes` for why "suggested" was kept anyway: `mandatedFrom` can only ever
  // be a single date, and the real statute's own transitional articles (145l/145m) make a single
  // date wrong for most taxpayers).

  it('lower-cased or absent country codes never crash — no fact, not a throw', () => {
    expect(defaultChannelPolicyCatalog.factsFor('fr')).toEqual(defaultChannelPolicyCatalog.factsFor('FR'));
    expect(defaultChannelPolicyCatalog.factsFor('')).toEqual([]);
  });

  it('a country with no file at all gets no fact — no permissive fallback, and no mandate either', () => {
    expect(defaultChannelPolicyCatalog.factsFor('GB')).toEqual([]);
    expect(defaultChannelPolicyCatalog.factsFor('US')).toEqual([]);
  });

  it(
    'DE and PT now HAVE a channel-policy file each (added once the five-country catalog gap was closed) ' +
      'but both ship `facts: []` — German law (UStG § 14/§ 27 Abs. 38) mandates a FORMAT, never a channel, ' +
      'and Portuguese law (Decreto-Lei n.º 28/2019 art. 12.º) leaves electronic transmission itself ' +
      "consensual/optional; see each file's own `notes` for the sourced legal reasoning. A file that " +
      'exists with zero facts is NOT the same thing as no file at all (the case above): the difference ' +
      "is invisible to `factsFor()`'s return value, but very much intended and visible in " +
      "`data/all.spec.ts` (both files are now discovered) and in each file's own `notes`.",
    () => {
      expect(defaultChannelPolicyCatalog.factsFor('DE')).toEqual([]);
      expect(defaultChannelPolicyCatalog.factsFor('PT')).toEqual([]);
    },
  );

  it('every shipped file has already passed provenance validation at load time', () => {
    expect(ALL_CHANNEL_POLICY_FILES.length).toBeGreaterThan(0);
    for (const file of ALL_CHANNEL_POLICY_FILES) {
      for (const fact of file.facts) {
        expect(() => assertValidChannelPolicyFact(fact, 'test')).not.toThrow();
      }
    }
  });

  it('a custom catalog built from an unsourced fixture is what the assert actually rejects', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        { providerId: 'pdp', requirement: 'suggested', provenance: {} as never },
        'fixture',
      ),
    ).toThrow(InvalidChannelPolicyProvenanceError);
  });

  it('an "unverified" fact with no resolutionNote is rejected the same way', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'suggested',
          provenance: { kind: 'unverified', resolutionNote: '  ' },
        },
        'fixture',
      ),
    ).toThrow(InvalidChannelPolicyProvenanceError);
  });

  // The mutation this exact test is written to catch: a `mandated` fact that
  // manages to load with anything less than a real ('legal') citation would mean this product could
  // claim "the law requires this channel" on an unverified guess. See schema.ts's own header.
  it('a "mandated" fact with "unverified" provenance is REJECTED at load — a mandate must be sourced', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          provenance: { kind: 'unverified', resolutionNote: 'not actually checked' },
        },
        'fixture',
      ),
    ).toThrow(/must carry a real citation/);
  });

  it('a "mandated" fact with no "mandatedFrom" is REJECTED at load', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      ),
    ).toThrow(/no "mandatedFrom" date/);
  });

  it('a well-formed "mandated" fact (legal provenance + mandatedFrom) loads fine', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      ),
    ).not.toThrow();
  });

  // `scope` used to be a free-form `Record<string, unknown>` that nothing read. It is now read, and
  // it DISARMS a mandate, so the four tests below exist to keep it closed: an ignored key or value
  // here would mean a narrowing an author believed they declared silently doing nothing (or, the
  // other way round, a mandate staying armed on an invoice a data file meant to release).
  it('a "scope" with an unknown key is REJECTED at load rather than ignored', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          scope: { role: 'B2B' } as never,
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      ),
    ).toThrow(/unknown "scope" key "role"/);
  });

  it('a "scope.parties" with an unknown value is REJECTED at load', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          scope: { parties: 'cross-border' } as never,
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      ),
    ).toThrow(/only value this format understands today is "domestic"/);
  });

  it('an EMPTY "scope" is REJECTED - a narrowing that narrows nothing is a mistake, not a default', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          scope: {},
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      ),
    ).toThrow(/empty "scope"/);
  });

  it('a "scope.buyerType" naming an unknown party type is REJECTED at load', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          scope: { buyerType: ['BUSINESS'] } as never,
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      ),
    ).toThrow(/unknown "scope.buyerType" party type "BUSINESS"/);
  });

  it('an empty "scope.buyerType" is REJECTED at load', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          scope: { buyerType: [] },
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      ),
    ).toThrow(/empty "scope.buyerType"/);
  });

  it('a "scope.seller" that is not an object, names no attribute, or lists no value is REJECTED at load', () => {
    const withSeller = (seller: unknown) => () =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandated',
          mandatedFrom: '2026-09-01',
          scope: { seller } as never,
          provenance: { kind: 'legal', sourceText: 'Some exact legal text.', sourceCheckedAt: '2026-08-27' },
        },
        'fixture',
      );

    expect(withSeller(['SME'])).toThrow(/a condition must be an object/);
    expect(withSeller({})).toThrow(/a condition names no attribute/);
    expect(withSeller({ sizeCategory: [] })).toThrow(/condition "sizeCategory" must list at least one value/);
    expect(withSeller({ sizeCategory: 'SME' })).toThrow(
      /condition "sizeCategory" must list at least one value/,
    );
  });

  it('the two shipped mandates both declare `scope.parties: "domestic"` - the statutory restriction each one quotes', () => {
    // Not a style assertion: `fr.json`'s own `sourceText` is about the plateforme agréée between
    // parties established in France, and `it.json`'s quotes "tra soggetti residenti o stabiliti nel
    // territorio dello Stato" verbatim. Dropping this field from either file would silently restore
    // the bug this whole mechanism exists to fix.
    const mandatesWithScope = ALL_CHANNEL_POLICY_FILES.flatMap((file) =>
      file.facts.filter((fact) => fact.requirement === 'mandated'),
    );
    expect(mandatesWithScope.length).toBeGreaterThan(0);
    for (const fact of mandatesWithScope) {
      expect(fact.scope).toMatchObject({ parties: 'domestic' });
    }
  });

  it('a fact with no valid "requirement" is rejected', () => {
    expect(() =>
      assertValidChannelPolicyFact(
        {
          providerId: 'pdp',
          requirement: 'mandatory' as never,
          provenance: { kind: 'unverified', resolutionNote: 'x' },
        },
        'fixture',
      ),
    ).toThrow(/no valid "requirement"/);
  });

  it('a bespoke catalog (constructor injection) is independent of the shipped one', () => {
    const custom = new ChannelPolicyCatalog([
      {
        countryCode: 'DE',
        facts: [
          {
            providerId: 'xrechnung',
            requirement: 'suggested',
            provenance: { kind: 'unverified', resolutionNote: 'test fixture' },
          },
        ],
      },
    ]);
    expect(custom.factsFor('DE')).toEqual([
      {
        providerId: 'xrechnung',
        requirement: 'suggested',
        provenance: { kind: 'unverified', resolutionNote: 'test fixture' },
      },
    ]);
    expect(custom.factsFor('FR')).toEqual([]); // the shipped fr.json is NOT implicitly merged in
  });
});
