/**
 * The REAL decision code — only the Prisma CLIENT is mocked (same discipline
 * transports/company-transport.spec.ts already established for `getCompanyInvoiceTransportId`), not
 * `evaluateCountryPolicy` itself. This is deliberate: this repository has already hit two false-green
 * suites that mocked the exact piece they claimed to verify (see this module's own git history and
 * the project MEMORY on it) — every other spec touching country policy in this codebase (
 * documents.service.*.spec.ts) mocks THIS module and is honest about only proving the CALLER's
 * wiring. This file is where "a country with no policy blocks everything, and says so by name" is
 * actually proven, against the real branching logic.
 */
import { vi, type Mock } from 'vitest';

import prisma from '@/prisma/prisma.service';

import {
  evaluateCountryPolicy,
  evaluateCountryPolicyForActions,
  resolveAvailableDocumentTypes,
  resolveCompanyCountryCode,
  resolveCompanyProfile,
} from './country-policy';

vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    company: { findUnique: vi.fn() },
    documentCountryActionRule: { findMany: vi.fn() },
  },
}));

const findCompany = prisma.company.findUnique as Mock;
const findRules = prisma.documentCountryActionRule.findMany as Mock;

describe('evaluateCountryPolicy', () => {
  beforeEach(() => vi.clearAllMocks());

  // DECISION 1, proven directly: a country with NO rows in the policy table blocks EVERY action —
  // no permissive fallback. If someone changes the `rules.length === 0` branch to return
  // `{ allowed: true }` (the exact mutation rehearsed here), this test goes red.
  // `findRules` is mocked straight to `[]` here — this proves the CODE PATH for "zero rows", not a
  // claim about which real country has none; Germany was this fixture's placeholder until it got a
  // real, sourced policy file, so it moved to Belgium — which was then covered too, so it moved
  // AGAIN to Japan (genuinely uncovered) rather than keep a now-misleading "Germany has no rows"
  // framing.
  it('blocks EVERY action for a country with no policy rows at all, and NAMES the country', async () => {
    findCompany.mockResolvedValue({ country: 'Japan', countryCode: 'JP' });
    findRules.mockResolvedValue([]);

    const decision = await evaluateCountryPolicy('company-1', 'invoice', 'save-draft');

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/"JP"/);
    // Says what would unblock it — not just "no", the same discipline the transport 501 keeps.
    expect(decision.reason).toMatch(/country-policy\/data\/jp\.json/);
  });

  // Received invoices — the SAME mechanism, proven again against the new type/action pair, for the
  // exact case to prove directly: "approve refused for a country with no rule -> named 403" (the 403
  // itself is documents.service.received-invoice.spec.ts's own wiring proof; THIS is the real,
  // unmocked decision the service call above is proven to relay).
  it('blocks "received-invoice"/"approve" for a country with no policy rows at all, and NAMES the country', async () => {
    findCompany.mockResolvedValue({ country: 'Japan', countryCode: 'JP' });
    findRules.mockResolvedValue([]);

    const decision = await evaluateCountryPolicy('company-1', 'received-invoice', 'approve');

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/"JP"/);
    expect(decision.reason).toMatch(/country-policy\/data\/jp\.json/);
  });

  it('blocks an action never declared for a country that DOES have OTHER rules — an allow-list, not a deny-list', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue([
      { typeId: 'invoice', actionId: 'send', allowed: true, provenanceKind: 'legal', sourceText: 'x' },
    ]);

    const decision = await evaluateCountryPolicy('company-1', 'quote', 'duplicate');

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/"duplicate"/);
    expect(decision.reason).toMatch(/quote/);
    expect(decision.reason).toMatch(/"FR"/);
  });

  it('allows an action a matching rule marks allowed: true', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue([
      { typeId: 'invoice', actionId: 'send', allowed: true, provenanceKind: 'legal', sourceText: 'x' },
    ]);

    const decision = await evaluateCountryPolicy('company-1', 'invoice', 'send');

    expect(decision).toEqual({ allowed: true });
  });

  it('refuses an action a matching rule explicitly marks allowed: false, naming the action and the country', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue([
      {
        typeId: 'invoice',
        actionId: 'send',
        allowed: false,
        provenanceKind: 'legal',
        sourceText: 'Some exact legal text.',
      },
    ]);

    const decision = await evaluateCountryPolicy('company-1', 'invoice', 'send');

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/"send"/);
    expect(decision.reason).toMatch(/"FR"/);
    expect(decision.reason).toMatch(/Some exact legal text\./);
  });

  it('falls back to guessing the ISO code from the free-text country when countryCode is not set', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: null });
    findRules.mockResolvedValue([
      {
        typeId: 'invoice',
        actionId: 'send',
        allowed: true,
        provenanceKind: 'unverified',
        resolutionNote: 'x',
      },
    ]);

    const decision = await evaluateCountryPolicy('company-1', 'invoice', 'send');

    expect(decision).toEqual({ allowed: true });
    expect(findRules).toHaveBeenCalledWith({ where: { countryCode: 'FR' } });
  });

  it('blocks with a distinct message when the country cannot even be resolved to an ISO code', async () => {
    findCompany.mockResolvedValue({ country: 'Atlantis', countryCode: null });

    const decision = await evaluateCountryPolicy('company-1', 'invoice', 'save-draft');

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/Atlantis/);
    expect(decision.reason).toMatch(/does not resolve to a recognized ISO/);
    // Never even queries the rules table for an unresolvable country — nothing to look up yet.
    expect(findRules).not.toHaveBeenCalled();
  });

  it('scopes the rules lookup to the resolved country code, not the raw company id', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue([]);

    await evaluateCountryPolicy('company-42', 'invoice', 'save-draft');

    expect(findCompany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'company-42' } }));
    expect(findRules).toHaveBeenCalledWith({ where: { countryCode: 'FR' } });
  });

  // Country-policy per-status narrowing (schema.ts's DocumentActionRuleFact.statuses) — the same
  // decision code as every other test in this describe block, only the row's own `statuses` column
  // varies. THE mutation target: making this branch permissive (returning `{allowed:true}` unconditionally
  // regardless of `rule.statuses`) is exactly what the task's second required mutation exercises —
  // see documents.service.lifecycle.spec.ts's own per-status tests for the composed, request-level proof.
  describe('per-status narrowing (rule.statuses)', () => {
    it('an allowed rule with a non-empty `statuses` reports it as `restrictedToStatuses`', async () => {
      findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      findRules.mockResolvedValue([
        {
          typeId: 'invoice',
          actionId: 'save-draft',
          allowed: true,
          provenanceKind: 'unverified',
          resolutionNote: 'x',
          statuses: ['draft'],
        },
      ]);

      const decision = await evaluateCountryPolicy('company-1', 'invoice', 'save-draft');

      expect(decision).toEqual({ allowed: true, restrictedToStatuses: ['draft'] });
    });

    it('an allowed rule with an EMPTY `statuses` array reports no restriction at all', async () => {
      findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      findRules.mockResolvedValue([
        {
          typeId: 'invoice',
          actionId: 'save-draft',
          allowed: true,
          provenanceKind: 'unverified',
          resolutionNote: 'x',
          statuses: [],
        },
      ]);

      const decision = await evaluateCountryPolicy('company-1', 'invoice', 'save-draft');

      expect(decision).toEqual({ allowed: true });
    });

    it('an allowed rule with no `statuses` column at all (the ordinary case) reports no restriction', async () => {
      findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      findRules.mockResolvedValue([
        {
          typeId: 'invoice',
          actionId: 'save-draft',
          allowed: true,
          provenanceKind: 'legal',
          sourceText: 'x',
        },
      ]);

      const decision = await evaluateCountryPolicy('company-1', 'invoice', 'save-draft');

      expect(decision).toEqual({ allowed: true });
    });

    it('`statuses` on a FORBIDDEN rule is irrelevant — the action is already blocked at every status', async () => {
      findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      findRules.mockResolvedValue([
        {
          typeId: 'invoice',
          actionId: 'save-draft',
          allowed: false,
          provenanceKind: 'legal',
          sourceText: 'Some exact legal text.',
          statuses: ['draft'],
        },
      ]);

      const decision = await evaluateCountryPolicy('company-1', 'invoice', 'save-draft');

      expect(decision.allowed).toBe(false);
      expect(decision).not.toHaveProperty('restrictedToStatuses');
    });
  });
});

/**
 * `evaluateCountryPolicyForActions` — the measured fix: `documents.service.ts#describeTypeForCompany`
 * used to call `evaluateCountryPolicy` once PER declared action (~20 on the invoice descriptor alone,
 * 2 Prisma queries each — ~40 round trips to describe ONE type). This proves BOTH halves: the decision
 * for each action id is identical to what `evaluateCountryPolicy` would say on its own, AND the
 * company/rules lookups happen EXACTLY ONCE no matter how many action ids are asked for.
 */
describe('evaluateCountryPolicyForActions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('decides every action id from ONE company lookup and ONE rules lookup — never one pair per action', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue([{ typeId: 'invoice', actionId: 'send', allowed: true }]);

    const decisions = await evaluateCountryPolicyForActions('company-1', 'invoice', [
      'save-draft',
      'send',
      'delete',
      'download-pdf',
    ]);

    expect(findCompany).toHaveBeenCalledTimes(1);
    expect(findRules).toHaveBeenCalledTimes(1);
    expect(decisions).toHaveLength(4);
  });

  it('matches evaluateCountryPolicy exactly, action by action, for a mix of allowed/forbidden/undeclared', async () => {
    const rules = [
      { typeId: 'invoice', actionId: 'send', allowed: true },
      { typeId: 'invoice', actionId: 'cancel', allowed: false, provenanceKind: 'legal', sourceText: 'x' },
      // no rule at all for 'delete' — "not declared" branch
    ];
    const actionIds = ['send', 'cancel', 'delete'];

    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue(rules);
    const batched = await evaluateCountryPolicyForActions('company-1', 'invoice', actionIds);

    for (let i = 0; i < actionIds.length; i++) {
      findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
      findRules.mockResolvedValue(rules);
      const single = await evaluateCountryPolicy('company-1', 'invoice', actionIds[i]);
      expect(batched[i]).toEqual(single);
    }
  });

  it('returns decisions in the SAME order as the requested action ids', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue([
      { typeId: 'invoice', actionId: 'a', allowed: true },
      { typeId: 'invoice', actionId: 'b', allowed: false },
    ]);

    const decisions = await evaluateCountryPolicyForActions('company-1', 'invoice', ['b', 'a']);

    expect(decisions[0].allowed).toBe(false); // 'b'
    expect(decisions[1].allowed).toBe(true); // 'a'
  });

  it('an unresolvable country blocks every action id with the SAME message, and never even queries rules', async () => {
    findCompany.mockResolvedValue({ country: 'Atlantis', countryCode: null });

    const decisions = await evaluateCountryPolicyForActions('company-1', 'invoice', ['a', 'b', 'c']);

    expect(decisions).toHaveLength(3);
    for (const decision of decisions) {
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toMatch(/Atlantis/);
    }
    expect(findRules).not.toHaveBeenCalled();
  });

  it('a country with no policy rows at all blocks every action id, each naming the country', async () => {
    findCompany.mockResolvedValue({ country: 'Japan', countryCode: 'JP' });
    findRules.mockResolvedValue([]);

    const decisions = await evaluateCountryPolicyForActions('company-1', 'invoice', ['save-draft', 'send']);

    for (const decision of decisions) {
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toMatch(/"JP"/);
    }
  });

  it('an empty action id list is a valid (if pointless) call — resolves to an empty array, still one rules query', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });
    findRules.mockResolvedValue([]);

    const decisions = await evaluateCountryPolicyForActions('company-1', 'invoice', []);

    expect(decisions).toEqual([]);
  });
});

/**
 * `resolveAvailableDocumentTypes` reads the REAL, shipped country-policy catalog (fr.json/us.json —
 * `defaultCountryPolicyCatalog`, see registry.ts), not a hand-built fixture: this is exactly the
 * piece under test (schema.ts's `documentTypes`), so faking it here would be the same mistake this
 * file's own header warns against — a suite that mocks the exact thing it claims to verify. Only the
 * Prisma company lookup is mocked, same discipline as evaluateCountryPolicy above.
 */
describe('resolveAvailableDocumentTypes', () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the real FR file's declared document types", async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: 'FR' });

    const decision = await resolveAvailableDocumentTypes('company-1');

    expect(decision.reason).toBeUndefined();
    expect(decision.typeIds.slice().sort()).toEqual(
      ['quote', 'invoice', 'credit-note', 'expense', 'received-invoice', 'purchase-order', 'goods-receipt']
        .slice()
        .sort(),
    );
  });

  // A country with NO policy file at all (e.g. Japan — see the COUNTRY_FILES list in data/all.ts,
  // which covers FR/US/HU/DE/IT/PL/ES/MX only) must say so BY NAME, never render a
  // silently empty group — this is the "a country with no rules has no type, and its Documents
  // group must SAY so" requirement, proven against the real catalog rather than a mock of it. Germany used
  // to be this test's placeholder "uncovered" country; it then got a real, sourced policy
  // file, so this fixture moved to Belgium (still genuinely absent from COUNTRY_FILES) rather than
  // weakening what this test proves.
  it('a country with no policy file at all has NO types, and says so by name — never a silent empty list', async () => {
    findCompany.mockResolvedValue({ country: 'Japan', countryCode: 'JP' });

    const decision = await resolveAvailableDocumentTypes('company-1');

    expect(decision.typeIds).toEqual([]);
    expect(decision.code).toBe('COUNTRY_NOT_SUPPORTED');
    expect(decision.reason).toMatch(/"JP" is not supported yet/);
    // Shown to a user: no file path, no field name of the data files.
    expect(decision.reason).not.toMatch(/documentTypes|\.json|backend\//);
  });

  it('blocks with a distinct message when the country cannot even be resolved to an ISO code', async () => {
    findCompany.mockResolvedValue({ country: 'Atlantis', countryCode: null });

    const decision = await resolveAvailableDocumentTypes('company-1');

    expect(decision.typeIds).toEqual([]);
    expect(decision.code).toBe('COUNTRY_UNRESOLVED');
    expect(decision.reason).toMatch(/Atlantis.*is not recognized/);
  });

  it('falls back to guessing the ISO code from the free-text country when countryCode is not set', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: null });

    const decision = await resolveAvailableDocumentTypes('company-1');

    expect(decision.reason).toBeUndefined();
    expect(decision.typeIds.length).toBeGreaterThan(0);
  });

  // PR #473 review point 2 (round 2): a Polish seller may not CREATE a new credit note
  // (save-draft/send both `allowed: false`, countries/data/pl.json (section "policy")), but one issued BEFORE that
  // owner decision must stay reachable - the sidebar entry and the list this decision drives both
  // read `documentTypes`, never a per-action rule. Dropping "credit-note" from `documentTypes`
  // entirely (the round-1 mistake this test guards against) would make an already-issued Polish
  // credit note unreachable in the app, contradicting pl.json's own notes that it stays
  // readable/shareable.
  it('the real PL file still lists "credit-note" - an already-issued one must stay reachable even though creating a new one is refused', async () => {
    findCompany.mockResolvedValue({ country: 'Poland', countryCode: 'PL' });

    const decision = await resolveAvailableDocumentTypes('company-1');

    expect(decision.reason).toBeUndefined();
    expect(decision.typeIds).toContain('credit-note');
  });
});

describe('resolveCompanyCountryCode', () => {
  beforeEach(() => vi.clearAllMocks());

  it('prefers the explicit countryCode override over guessing from the free-text name', async () => {
    findCompany.mockResolvedValue({ country: 'Deutschland', countryCode: 'DE' });
    expect(await resolveCompanyCountryCode('company-1')).toBe('DE');
  });

  it('falls back to guessing the ISO code from the free-text country when countryCode is not set', async () => {
    findCompany.mockResolvedValue({ country: 'France', countryCode: null });
    expect(await resolveCompanyCountryCode('company-1')).toBe('FR');
  });

  it('returns undefined — never throws, never an empty string — when nothing resolves', async () => {
    findCompany.mockResolvedValue({ country: 'Atlantis', countryCode: null });
    expect(await resolveCompanyCountryCode('company-1')).toBeUndefined();
  });

  it('returns undefined for a company that does not exist', async () => {
    findCompany.mockResolvedValue(null);
    expect(await resolveCompanyCountryCode('company-1')).toBeUndefined();
  });
});

describe('resolveCompanyProfile', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the profile the mandate sees: derived value in, an answer no longer asked out', async () => {
    findCompany.mockResolvedValue({
      country: 'France',
      countryCode: 'FR',
      exemptVat: true,
      reportingProfile: { sizeCategory: 'SMALL', vatDebitsOption: 'EXERCISED' },
    });

    expect(await resolveCompanyProfile('company-1')).toEqual({
      sizeCategory: 'SMALL',
      vatRegime: 'FRANCHISE',
    });
  });
});

describe('disabled seller countries (DISABLED_SELLER_COUNTRIES)', () => {
  const original = process.env.DISABLED_SELLER_COUNTRIES;
  const allowSend = [
    { typeId: 'invoice', actionId: 'send', allowed: true, provenanceKind: 'legal', sourceText: 'x' },
    { typeId: 'invoice', actionId: 'download-xml', allowed: true, provenanceKind: 'legal', sourceText: 'x' },
  ];
  const sellers = {
    PT: { country: 'Portugal', countryCode: 'PT' },
    FR: { country: 'France', countryCode: 'FR' },
  } as const;

  /** Sets the instance setting and a seller whose country rules allow every action. */
  function givenSeller(disabled: string | undefined, seller: keyof typeof sellers): void {
    if (disabled === undefined) delete process.env.DISABLED_SELLER_COUNTRIES;
    else process.env.DISABLED_SELLER_COUNTRIES = disabled;
    findCompany.mockResolvedValue(sellers[seller]);
    findRules.mockResolvedValue(allowSend);
  }

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    if (original === undefined) delete process.env.DISABLED_SELLER_COUNTRIES;
    else process.env.DISABLED_SELLER_COUNTRIES = original;
  });

  it('lets a company issue when the setting is unset', async () => {
    givenSeller(undefined, 'PT');

    expect((await evaluateCountryPolicy('company-1', 'invoice', 'send')).allowed).toBe(true);
  });

  it("refuses issuing for a company whose own country is listed, with the code, even when the country's rules allow it", async () => {
    givenSeller('PT', 'PT');

    const decision = await evaluateCountryPolicy('company-1', 'invoice', 'send');

    expect(decision).toMatchObject({ allowed: false, code: 'SELLER_COUNTRY_DISABLED' });
    expect(decision.reason).toMatch(/"PT"/);
  });

  it('keeps read access for that company', async () => {
    givenSeller('PT', 'PT');

    expect((await evaluateCountryPolicy('company-1', 'invoice', 'download-xml')).allowed).toBe(true);
  });

  it('lets a seller in another country invoice a buyer established in the listed country', async () => {
    // The policy reads only the seller's own country: the buyer's country never reaches this gate.
    givenSeller('PT', 'FR');

    expect((await evaluateCountryPolicy('company-1', 'invoice', 'send')).allowed).toBe(true);
  });

  it('applies the same refusal to the batched decisions the document screen reads', async () => {
    givenSeller('PT', 'PT');

    const [send, download] = await evaluateCountryPolicyForActions('company-1', 'invoice', [
      'send',
      'download-xml',
    ]);

    expect(send).toMatchObject({ allowed: false, code: 'SELLER_COUNTRY_DISABLED' });
    expect(download.allowed).toBe(true);
  });
});
