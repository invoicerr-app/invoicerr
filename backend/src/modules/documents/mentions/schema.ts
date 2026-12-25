/**
 * The country MANDATORY-MENTIONS file format ("mentions obligatoires"). A mention
 * is a legal text a country requires on EVERY invoice (BG-1 in EN 16931 terms -- BT-21 subject code +
 * BT-22 free text), resolved for a document's own issue date. Same file-per-country, load-time-gated
 * shape `transports/channel-policy/schema.ts` already established for a DIFFERENT country-is-data
 * concern -- see this module's own `data/all.ts` header for why this format is LOADED, never SEEDED
 * into a table the way `country-policy/` is.
 *
 * REPRISE, near verbatim, of `compliance/profiles/schema.ts`'s own `InvoiceNoteRule`/`TemporalValue`
 * (git tag `avant-refonte-documents`) -- see `invoice-notes.ts`'s own header for the resolver this
 * schema feeds, reprised the same way.
 *
 * France is the case that forced this: C. com. art. L441-9 I al. 5 puts THREE mentions in a single
 * sentence -- the early-payment discount terms, the late-payment rate, and the fixed recovery
 * indemnity -- and omitting them is an administrative offence (L441-9 II: up to 75 000 EUR for a
 * natural person, 375 000 EUR for a company). A real PDP sandbox deposit was REJECTED over exactly
 * this (fr:213 -- see `../transports/superpdp/superpdp.live.spec.ts`'s own header for the round-trip this data
 * exists to fix), not a hypothetical.
 *
 * Declared as DATA, never as a branch on the country: `invoice-notes.ts#resolveInvoiceNotes` renders
 * whatever a country's file lists, and a country with no file lists nothing.
 */
import { ProfileCondition } from '../company-profile/schema';
import { assertValidPolicyProvenance, PolicyProvenance } from '../country-policy/schema';

/** Every rule list here is temporal. `validTo` is EXCLUSIVE; absence means "open-ended" -- the exact
 *  convention `transports/channel-policy/schema.ts`'s own `mandatedFrom` half-open window follows,
 *  restated here as a proper `[validFrom, validTo)` pair because a mention (unlike a mandate) can
 *  also stop applying (a repealed article), not just start. */
export interface Temporal<T> {
  validFrom: string; // ISO date
  validTo?: string; // ISO date, exclusive
  value: T;
}

/**
 * A mention a country requires on every invoice -- BG-1 in EN 16931 terms.
 *
 * `text` may carry `{placeholders}` resolved from a file's own `noteValues` -- the French late-payment
 * rate changes every six months, so freezing it as a plain string here would silently print a stale
 * rate the day the ECB rate moves without this file being touched.
 */
export interface InvoiceNoteRule {
  /** UNTDID 4451 subject code (BT-21). Optional: BT-22 alone is a valid note. */
  subjectCode?: string;
  /** BT-22. `{name}` placeholders are substituted from the resolved values at the issue date. */
  text: string;
  /**
   * Printed INSTEAD of `text` when a `{placeholder}` in it has no dated `noteValues` entry covering
   * the issue date because the table's LAST window has already ended (a maintenance lapse past its
   * own scheduled next check -- see `noteValues.lateFeeRate`'s own header in `data/fr.json`), never
   * because the table has not started yet (that case still hard-refuses -- see
   * `invoice-notes.ts#hasTableRunOut`).
   *
   * Issue #519: France's late-payment rate is ITSELF defined by C. com. art. L441-10 II as a rule
   * ("le taux d'intérêt appliqué par la Banque centrale européenne à son opération de refinancement
   * la plus récente majoré de 10 points de pourcentage"), read again every 1 January and 1 July --
   * the statute never fixes a number, only a formula. No primary or official source found (Légifrance
   * L441-9/L441-10, the DGCCRF's own "Délais de paiement" fiche pratique, economie.gouv.fr) requires
   * the INVOICE to print a pre-computed percentage rather than that same formula -- stating the rule
   * is, if anything, closer to the statute's own words than a number that goes stale twice a year.
   * A send must never fail because nobody has entered the next dated figure yet: this field is the
   * data-only escape hatch, never a hardcoded branch on the country.
   *
   * Plain text, never itself carrying `{placeholders}` -- the whole point is to need no table lookup
   * once used.
   */
  fallbackText?: string;
  /** The article this mention discharges -- carried so a reader can check it, and shown in no UI.
   *  MANDATORY: `assertValidMentionRule` below refuses to load a rule with no `legalRef`, the same
   *  "a mandate without a citation does not load" discipline
   *  `transports/channel-policy/schema.ts#assertValidChannelPolicyFact` already holds for a
   *  `mandated` channel fact -- a mandatory mention is exactly as much a legal claim as a channel
   *  mandate is. */
  legalRef: string;
  /**
   * Marks a mention the LAW supplies a value for, as opposed to one that states a commercial choice.
   * Only `statutory: true` rules are ever emitted by `resolveInvoiceNotes` -- a mention that states a
   * COMMERCIAL choice (a stipulated rate different from the statutory one, real discount terms) must
   * come from the user; inventing one on their behalf would put a claim on their invoice they never
   * made. No shipped rule today sets this to `false` -- the field exists so a FUTURE non-statutory
   * mention (were one ever added) is excluded by construction, not by a caller remembering to filter.
   */
  statutory: boolean;
  /**
   * The mention applies only to a seller whose company profile declares one of the listed values for
   * every attribute named here. Strict: an undeclared attribute does not match, so a mention stating
   * a fact about the seller (a VAT option, a VAT group) is never printed on their behalf.
   */
  sellerMustDeclare?: ProfileCondition;
  /**
   * Holds the mention back, for issue dates before `until`, from a seller whose profile declares a
   * listed value for every attribute of `seller`. An undeclared attribute does not defer.
   */
  deferredFor?: { seller: ProfileCondition; until: string };
  /** Stable name of the declaration this mention makes, for a format that writes it as a flag. */
  key?: string;
  /** Applies only to a document whose boolean field of this name is ticked. */
  documentFlag?: string;
  /** Left off a document whose every line has one of these EN 16931 VAT categories. */
  exceptWhenEveryLineCategory?: string[];
  /** One mention per distinct value of `field` on the lines at these VAT rates, as `{lineValue}`. */
  lineValue?: { field: string; vatRates: string[] };
  provenance?: PolicyProvenance;
  /** Free-form sourcing/maintenance note -- same convention as `country-policy/schema.ts`'s own
   *  per-rule `notes`. JSON carries no comments, so a maintenance instruction that would be a code
   *  comment on a TS file (e.g. "update this twice a year") lives here instead. */
  notes?: string;
}

/**
 * A value that changes on a calendar schedule and must be FROZEN AT ISSUE DATE, never recomputed.
 *
 * France's supplementary late-payment rate is the ECB main refinancing rate plus ten points, read at
 * 1 January for the first half-year and 1 July for the second (C. com. art. L441-10 II). An invoice
 * issued in July carries July's rate FOR EVER -- re-resolving it in a later semester would restate a
 * document that was correct when issued. This is the property `invoice-notes.ts#resolveInvoiceNotes`
 * exists to guarantee: it always resolves against the caller's `at` (the document's own issue date),
 * never `new Date()`.
 */
export interface TemporalValue {
  validFrom: string;
  validTo?: string;
  value: string;
  /** Free-form sourcing/maintenance note, same convention as `InvoiceNoteRule.notes`. */
  notes?: string;
}

export interface CountryMentionsFile {
  /** ISO 3166-1 alpha-2, uppercase -- must match the file's own name (data/all.ts checks this). */
  countryCode: string;
  invoiceNotes: Temporal<InvoiceNoteRule>[];
  /** Named values the notes interpolate, each on its own calendar. Keyed by placeholder name. */
  noteValues?: Record<string, TemporalValue[]>;
  /** Free-form, file-level caveats -- e.g. the "maintain this twice a year" instruction for a rate
   *  table, or a nuance about why a code is used that no local text actually names. Distinct from a
   *  per-rule `notes`, which explains ONE mention. */
  notes?: string;
  /** Present when invoices issued in this country print a "Remit to" block: the seller's name and
   *  address, stating where payment is sent. A layout convention, not a legal mention, so it is never
   *  part of `invoiceNotes` and never exported as BG-1. */
  remitTo?: RemitToBlockFact;
}

export interface RemitToBlockFact {
  /** What establishes the convention, quoted or described, so a reader can check it. */
  source: string;
  sourceCheckedAt: string;
}

export class InvalidMentionRuleError extends Error {}

export function assertValidRemitToBlock(fact: RemitToBlockFact, context: string): void {
  if (!fact?.source?.trim()) {
    throw new InvalidMentionRuleError(`${context}: "remitTo" has no "source".`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fact.sourceCheckedAt ?? '')) {
    throw new InvalidMentionRuleError(`${context}: "remitTo" has no ISO "sourceCheckedAt" date.`);
  }
}

function assertValidProfileCondition(condition: ProfileCondition, context: string): void {
  const entries = Object.entries(condition ?? {});
  if (!entries.length || entries.some(([, values]) => !Array.isArray(values) || !values.length)) {
    throw new InvalidMentionRuleError(
      `${context}: a seller condition needs at least one value per attribute.`,
    );
  }
}

/**
 * The one gate a mention cannot get past without a real citation -- same role
 * `transports/channel-policy/schema.ts#assertValidChannelPolicyFact` plays for a channel mandate.
 * Called from `data/all.ts` at load time (see that file's header for why this is enough here, unlike
 * `country-policy/`'s own two-gate discipline: this format is never mirrored into a database the
 * `country-policy/` one is, so there is no second write path that could skip the file loader).
 */
export function assertValidMentionRule(entry: Temporal<InvoiceNoteRule>, context: string): void {
  const rule = entry.value as InvoiceNoteRule | null | undefined;
  const label = rule?.subjectCode ?? '(no subjectCode)';

  if (!rule || typeof rule.text !== 'string' || !rule.text.trim()) {
    throw new InvalidMentionRuleError(
      `${context}: mention "${label}" has no "text" -- a mandatory mention may never exist with no ` +
        'content to print (BT-22 is what discharges the legal obligation).',
    );
  }
  if (!rule.legalRef?.trim()) {
    throw new InvalidMentionRuleError(
      `${context}: mention "${label}" has no "legalRef" -- a mandatory mention may never be emitted ` +
        'without saying which legal text imposes it.',
    );
  }
  if (typeof rule.statutory !== 'boolean') {
    throw new InvalidMentionRuleError(
      `${context}: mention "${label}" has no boolean "statutory" flag -- whether a mention may be ` +
        'emitted without asking the user anything must be stated explicitly, never assumed.',
    );
  }
  if (!entry.validFrom?.trim()) {
    throw new InvalidMentionRuleError(`${context}: mention "${label}" has no "validFrom" date.`);
  }
  if (rule.sellerMustDeclare !== undefined) {
    assertValidProfileCondition(rule.sellerMustDeclare, `${context}: mention "${label}"`);
  }
  if (rule.deferredFor !== undefined) {
    assertValidProfileCondition(rule.deferredFor.seller, `${context}: mention "${label}"`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.deferredFor.until ?? '')) {
      throw new InvalidMentionRuleError(
        `${context}: mention "${label}" has no ISO "deferredFor.until" date.`,
      );
    }
  }
  assertValidDocumentConditions(rule, `${context}: mention "${label}"`);
  if (rule.fallbackText !== undefined && !rule.fallbackText.trim()) {
    throw new InvalidMentionRuleError(
      `${context}: mention "${label}" declares a "fallbackText" that is empty -- either give it real ` +
        'wording or drop the field, never a blank fallback for a legally mandated mention.',
    );
  }
}

function assertValidDocumentConditions(rule: InvoiceNoteRule, context: string): void {
  const filled = (value: unknown) => typeof value === 'string' && value.trim() !== '';
  const list = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(filled);
  const { documentFlag, exceptWhenEveryLineCategory, lineValue, provenance } = rule;
  if (documentFlag !== undefined && !filled(documentFlag)) {
    throw new InvalidMentionRuleError(`${context} has an empty "documentFlag".`);
  }
  if (exceptWhenEveryLineCategory !== undefined && !list(exceptWhenEveryLineCategory)) {
    throw new InvalidMentionRuleError(`${context} has an empty "exceptWhenEveryLineCategory".`);
  }
  const usable = lineValue && filled(lineValue.field) && list(lineValue.vatRates);
  if (lineValue && !(usable && rule.text.includes('{lineValue}'))) {
    throw new InvalidMentionRuleError(
      `${context}: "lineValue" needs a "field", "vatRates" and {lineValue} in the text.`,
    );
  }
  if (provenance !== undefined) {
    try {
      assertValidPolicyProvenance(provenance, context, 'a mention');
    } catch (error) {
      throw new InvalidMentionRuleError((error as Error).message);
    }
  }
}
