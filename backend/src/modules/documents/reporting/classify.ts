/**
 * The ONE pure classifier every declarative-reporting trigger asks before it enqueues a job: does
 * this obligation cover this operation, and can that be established without guessing?
 *
 * It is deliberately pure and synchronous: the caller (`operation-context.ts`) reads the company,
 * the client, the lines and the company profile once, and this file only compares them against the
 * country data. That keeps every decision testable against the real country files with no database,
 * exactly the discipline `transports/channel-policy/mandate.ts` already holds for the seller-side
 * channel mandate.
 *
 * Three verdicts, never two:
 * - `in`: the obligation covers this operation, the trigger may enqueue.
 * - `out`: the law does not cover it (a B2B invoice against a B2C fact, a payment on a
 *   goods-only invoice, an operation before its own start date). Nothing is sent, and nothing is
 *   journaled: an absence of obligation is not a blocked declaration.
 * - `undetermined`: the facts needed to answer are missing (no client type, no buyer country, no
 *   company size category). The caller journals `report:blocked` with this reason and sends nothing.
 *   A guess here would either declare an operation the law excludes or hide a real obligation.
 */
import { byCodeUnit } from '@/lib/compare';
import { PartyType } from '../country-identifiers/schema';
import { taxUnionOf } from '../tax/classification';
import { ReportingObligation } from './obligation-v2';
import { ReportingScopeEntry } from './schema';

export type LineNature = 'goods' | 'service';

export interface DeclarationOperation {
  /** Which declaration this operation asks about. A payment trigger must never re-fire the
   *  invoice-data fact, and a send trigger must never fire a payment fact. */
  kind: 'invoice' | 'payment';
  sellerCountryCode?: string;
  /** `Client.type` in this codebase's own vocabulary, undefined when the document has no client. */
  buyerType?: PartyType;
  buyerCountryCode?: string;
  /** Whether the buyer country is in the seller country's tax union; `undefined` when either is unknown. */
  buyerInSellerTaxUnion?: boolean;
  /** ISO date-only (`yyyy-mm-dd`) of the document; an obligation's window is judged on it. */
  documentIssueDate: string;
  /** The seller's resolved company profile, derived values included. */
  companyProfile: Record<string, string>;
  /** True when the company has NOT opted for VAT on debits (the default for a French company). */
  vatOnCollection: boolean;
  /**
   * The nature of each invoice line. `undefined` when at least one line cannot be classified (no
   * article, or an article this company no longer owns): a payment declaration then stays
   * undetermined rather than treating a possibly-service line as goods.
   */
  lineNatures?: LineNature[];
  /**
   * The VAT rate of each invoice line, in percent, `null` for a line with no usable rate. Known only
   * once the declaration job has priced the invoice (`reporting-runner.ts`); `undefined` at enqueue
   * time, when the exempt-operation check is left to the job.
   */
  lineVatRatePercents?: (number | null)[];
  /** The net amount of each invoice line, known when `lineVatRatePercents` is. */
  lineNetAmounts?: number[];
  /** Present only for a payment declaration. */
  payment?: { amountMinor: number; paidAt: string };
}

export type DeclarationVerdict =
  | { status: 'in'; scope: ReportingScopeEntry | 'all' }
  | { status: 'out'; reason: string }
  | { status: 'undetermined'; reason: string };

function matchesProfileCondition(
  conditions: Record<string, string[]>,
  profile: Record<string, string>,
): { matches: boolean; missing?: string } {
  for (const [key, values] of Object.entries(conditions)) {
    const declared = profile[key];
    if (declared === undefined || declared.trim() === '') return { matches: false, missing: key };
    if (!values.includes(declared)) return { matches: false };
  }
  return { matches: true };
}

function establishmentOf(operation: DeclarationOperation): 'domestic' | 'foreign' | undefined {
  if (!operation.sellerCountryCode || !operation.buyerCountryCode) return undefined;
  return operation.sellerCountryCode.toUpperCase() === operation.buyerCountryCode.toUpperCase()
    ? 'domestic'
    : 'foreign';
}

/** The seller is under the VAT franchise en base (art. 293 B): the one reading of its profile for it. */
export function isFranchiseSeller(companyProfile: Record<string, string> | undefined): boolean {
  return companyProfile?.vatRegime === 'FRANCHISE';
}

/**
 * Why a payment fact cannot fire because of the seller's VAT regime. Only payment data depends on it:
 * art. 290 A targets VAT exigible on collection, so the option for VAT on debits is out, and a seller
 * under the franchise en base sends none until legal counsel settles whether it owes payment data
 * (decided on issue #761). Sales data does not: the franchise en base (art. 293 B) is not one of the
 * art. 261 to 261 E exemptions art. 290 III carves out, and CGI ann. II art. 242 nonies O gives that
 * regime its own transmission frequency. The CGI articles are recodified in the CIBS from 2027-01-01
 * (ordonnance n° 2025-1247, renumbered by ordonnance n° 2026-671); the reasons cite both corpora, and
 * the successor article numbers are not restated until a consolidated CIBS page is read. Checked
 * before the scope entries so such a payment never needs a buyer type to be classified as out.
 */
function outBecauseOfSellerRegime(
  scopeEntries: ReportingScopeEntry[] | undefined,
  operation: DeclarationOperation,
): string | undefined {
  for (const entry of scopeEntries ?? []) {
    if (entry.transactions !== 'payments' || entry.vatOnCollection !== true) continue;
    if (isFranchiseSeller(operation.companyProfile)) {
      return (
        'The company is under the VAT franchise (franchise en base): its payment data is not ' +
        'declared until the open question on CGI art. 290 A (recodified in the CIBS from 2027-01-01) ' +
        'is answered.'
      );
    }
    if (!operation.vatOnCollection) {
      return (
        'The company opted for VAT on debits: payment data only covers VAT due on collection ' +
        '(CGI art. 290 A, recodified in the CIBS from 2027-01-01).'
      );
    }
  }
  return undefined;
}

/**
 * Whether a matched scope entry that excludes exempt operations still covers this invoice. Judged
 * last, after the windows, so an operation that is out for another reason (a business buyer, a date
 * before the company's start) never journals a blocked declaration for its rates.
 */
function exemptOperationVerdict(
  entry: ReportingScopeEntry,
  operation: DeclarationOperation,
): DeclarationVerdict | undefined {
  if (entry.excludesExemptOperations !== true) return undefined;
  // A seller under the franchise en base invoices every line at 0% without the operation being
  // exempt: the franchise (art. 293 B) is not one of the art. 261 to 261 E exemptions (#1035).
  if (isFranchiseSeller(operation.companyProfile)) return undefined;
  const rates = (operation.lineVatRatePercents ?? []).filter((rate): rate is number => rate !== null);
  if (rates.length === 0) return undefined;
  const zeroRated = rates.filter((rate) => rate === 0).length;
  if (zeroRated === 0) return undefined;
  if (zeroRated === rates.length) {
    return {
      status: 'out',
      reason:
        'Every line of this invoice is at 0% VAT and the company is not under the VAT franchise: it is ' +
        'an exempt operation, which this declaration does not cover.',
    };
  }
  return {
    status: 'undetermined',
    reason:
      'This invoice mixes lines at 0% VAT with taxed lines. Invoicerr cannot tell an exempt operation ' +
      'from an out-of-scope disbursement, so it does not declare the invoice on a guess.',
  };
}

function scopeMatches(entry: ReportingScopeEntry, operation: DeclarationOperation): DeclarationVerdict {
  if (entry.transactions === 'payments' && operation.kind !== 'payment') {
    return { status: 'out', reason: 'This fact covers payment data, not the invoice itself.' };
  }
  if (entry.transactions !== 'payments' && operation.kind === 'payment') {
    return { status: 'out', reason: 'This fact covers invoice data, not payment data.' };
  }

  if (!operation.buyerType) {
    return {
      status: 'undetermined',
      reason: 'The client has no type recorded, so the operation cannot be classified as B2C or B2B.',
    };
  }

  const establishment = establishmentOf(operation);
  if (entry.buyerEstablishment !== undefined && establishment === undefined) {
    return {
      status: 'undetermined',
      reason:
        'The buyer country cannot be resolved, so the operation cannot be classified as domestic or foreign.',
    };
  }

  if (entry.buyerTaxUnion !== undefined && !operation.buyerCountryCode) {
    return {
      status: 'undetermined',
      reason:
        'The buyer country cannot be resolved, so it cannot be told whether the buyer is in the tax union.',
    };
  }
  if (
    entry.buyerTaxUnion !== undefined &&
    operation.buyerCountryCode &&
    taxUnionOf(operation.buyerCountryCode) !== entry.buyerTaxUnion
  ) {
    return { status: 'out', reason: `The buyer is not established in the ${entry.buyerTaxUnion}.` };
  }
  if (entry.sameTaxUnion !== undefined && operation.buyerInSellerTaxUnion === undefined) {
    return {
      status: 'undetermined',
      reason: 'The buyer or seller country cannot be resolved, so the tax union of the operation is unknown.',
    };
  }

  if (entry.buyerType && !entry.buyerType.includes(operation.buyerType)) {
    return {
      status: 'out',
      reason: `The buyer is ${operation.buyerType}, which this obligation does not cover.`,
    };
  }
  if (entry.buyerEstablishment !== undefined && entry.buyerEstablishment !== establishment) {
    return { status: 'out', reason: 'The buyer establishment does not match this obligation.' };
  }

  if (entry.sameTaxUnion !== undefined && entry.sameTaxUnion !== operation.buyerInSellerTaxUnion) {
    return { status: 'out', reason: 'The buyer is not in the tax union this obligation covers.' };
  }

  switch (entry.transactions) {
    case 'b2c':
      if (operation.buyerType !== 'INDIVIDUAL') {
        return { status: 'out', reason: 'B2C data covers private buyers only.' };
      }
      break;
    case 'b2b-domestic':
      if (operation.buyerType !== 'COMPANY') {
        return { status: 'out', reason: 'Domestic B2B data covers business buyers only.' };
      }
      if (establishment === undefined || establishment === 'foreign') {
        return { status: 'out', reason: 'The buyer is established outside the seller country.' };
      }
      break;
    case 'international':
      if (operation.buyerType !== 'COMPANY') {
        return { status: 'out', reason: 'International B2B data covers business buyers only.' };
      }
      if (establishment === undefined || establishment === 'domestic') {
        return { status: 'out', reason: 'The buyer is established in the seller country.' };
      }
      break;
    case 'payments':
      if (!operation.payment) {
        return { status: 'out', reason: 'This fact covers payment data, not the invoice itself.' };
      }
      // The buyer types a payment fact covers are its own `buyerType`, checked above; a fact that
      // names none would declare every payment on a guess.
      if (!entry.buyerType) {
        return { status: 'out', reason: 'This payment fact names no buyer type it covers.' };
      }
      if (operation.lineNatures === undefined) {
        return {
          status: 'undetermined',
          reason:
            'At least one invoice line has no article and no supply type, so it cannot be classified as ' +
            'goods or services.',
        };
      }
      if (!operation.lineNatures.includes('service')) {
        return {
          status: 'out',
          reason: 'Payment data covers services only, and this invoice is goods-only.',
        };
      }
      if (servicesAmountToNothing(operation)) {
        return {
          status: 'out',
          reason: 'Payment data covers services only, and the services of this invoice amount to zero.',
        };
      }
      break;
  }

  return { status: 'in', scope: entry };
}

/** A free service line (offered delivery) leaves nothing to declare. Judged per VAT rate, as the
 *  payment is split; unknown before the invoice is priced. */
function servicesAmountToNothing(operation: DeclarationOperation): boolean {
  const { lineNatures = [], lineNetAmounts, lineVatRatePercents = [] } = operation;
  if (!lineNetAmounts) return false;
  const netByRate = new Map<number | null, number>();
  lineNatures.forEach((nature, index) => {
    if (nature !== 'service') return;
    const rate = lineVatRatePercents[index] ?? null;
    netByRate.set(rate, (netByRate.get(rate) ?? 0) + (lineNetAmounts[index] ?? 0));
  });
  return [...netByRate.values()].every((net) => net === 0);
}

/** What the classifier reads of an obligation. */
interface ClassifiableRule {
  scope?: ReportingScopeEntry[];
  windows?: { from: string; until?: string; companyProfile?: Record<string, string[]> }[];
  sellerConditions?: Record<string, string[]>;
}

/**
 * Whether an obligation covers this operation: its transaction scope, its applicability windows
 * (with their `until` day) and its own `sellerConditions`. It does not look at the obligation's
 * `trigger` or channels: choosing which obligations a trigger asks about is the caller's job.
 */
export function classifyObligation(
  obligation: ReportingObligation,
  operation: DeclarationOperation | undefined,
): DeclarationVerdict {
  return classifyRule(
    {
      scope: obligation.scope.transactions,
      windows: obligation.applicability?.map((window) => ({
        from: window.from,
        until: window.until,
        companyProfile: window.when?.companyProfile,
      })),
      sellerConditions: obligation.sellerConditions?.companyProfile,
    },
    operation,
  );
}

/**
 * Whether classifying this obligation needs the operation's facts (client, lines, seller options). An
 * unscoped obligation with no window and no seller condition (Portugal's) needs none, so its callers
 * never read the database for it. A payment always needs them: that stays the callers' call.
 */
export function needsOperationFacts(obligation: ReportingObligation): boolean {
  return Boolean(obligation.scope.transactions || obligation.applicability || obligation.sellerConditions);
}

type ApplicabilityWindow = NonNullable<ClassifiableRule['windows']>[number];

/** The first window the company profile matches, else the first profile answer missing to decide. */
function selectWindow(
  windows: ApplicabilityWindow[],
  profile: Record<string, string>,
): { window?: ApplicabilityWindow; missing?: string } {
  let missing: string | undefined;
  for (const window of windows) {
    if (!window.companyProfile) return { window };
    const matched = matchesProfileCondition(window.companyProfile, profile);
    if (matched.matches) return { window };
    missing = missing ?? matched.missing;
  }
  return { missing };
}

/**
 * Why a document predates the obligation: issued before the company's own start date, or, while the
 * profile cannot tell that date, before the earliest one any company has. Judged before the client and
 * the lines, so an old invoice (an imported one in particular) is never blocked over facts that could
 * not change the answer.
 */
function outBecauseIssuedBeforeStart(
  windows: ApplicabilityWindow[] | undefined,
  operation: Pick<DeclarationOperation, 'documentIssueDate' | 'companyProfile'>,
): string | undefined {
  if (!windows || windows.length === 0 || !operation.documentIssueDate) return undefined;
  const own = selectWindow(windows, operation.companyProfile ?? {}).window?.from;
  const start = own ?? windows.map((window) => window.from).sort(byCodeUnit)[0];
  if (operation.documentIssueDate >= start) return undefined;
  return own
    ? `This obligation starts on ${start} for this company.`
    : `This obligation starts on ${start} at the earliest.`;
}

/** Why this obligation never applies to a document issued on that date, or undefined when it may. */
export function issuedBeforeObligationReason(
  obligation: ReportingObligation,
  operation: Pick<DeclarationOperation, 'documentIssueDate' | 'companyProfile'>,
): string | undefined {
  const windows = obligation.applicability?.map((window) => ({
    from: window.from,
    companyProfile: window.when?.companyProfile,
  }));
  return outBecauseIssuedBeforeStart(windows, operation);
}

function classifyRule(
  rule: ClassifiableRule,
  operation: DeclarationOperation | undefined,
): DeclarationVerdict {
  // An unscoped obligation with no window and no seller condition (Portugal's) covers every document of
  // its types and needs no operation facts at all, so that path never reads the database.
  if (!rule.scope && !rule.windows && !rule.sellerConditions) {
    return { status: 'in', scope: 'all' };
  }

  if (!operation) {
    return {
      status: 'undetermined',
      reason: 'The operation could not be read, so this obligation cannot be classified.',
    };
  }

  const regimeReason = outBecauseOfSellerRegime(rule.scope, operation);
  if (regimeReason) return { status: 'out', reason: regimeReason };

  const beforeStartReason = outBecauseIssuedBeforeStart(rule.windows, operation);
  if (beforeStartReason) return { status: 'out', reason: beforeStartReason };

  // Scope before the rest of applicability: an operation this fact does not cover is out even when
  // the seller's profile is incomplete, so a B2B invoice never journals a blocked B2C declaration
  // for a missing size category.
  let scope: ReportingScopeEntry | 'all' = 'all';
  if (rule.scope && rule.scope.length > 0) {
    let matched: ReportingScopeEntry | undefined;
    for (const entry of rule.scope) {
      const verdict = scopeMatches(entry, operation);
      if (verdict.status === 'in') {
        matched = entry;
        break;
      }
      if (verdict.status === 'undetermined') return verdict;
    }
    if (!matched) return { status: 'out', reason: 'No scope entry covers this operation.' };
    scope = matched;
  }

  // A condition on the seller that holds for the whole obligation, judged after the scope for the same
  // reason as the windows below.
  if (rule.sellerConditions) {
    const matched = matchesProfileCondition(rule.sellerConditions, operation.companyProfile ?? {});
    if (matched.missing) {
      return {
        status: 'undetermined',
        reason: `The company has not declared "${matched.missing}", which decides whether this obligation applies.`,
      };
    }
    if (!matched.matches)
      return { status: 'out', reason: "The company does not meet this obligation's conditions." };
  }

  if (rule.windows && rule.windows.length > 0) {
    const { window: matchingWindow, missing } = selectWindow(rule.windows, operation.companyProfile ?? {});

    if (!matchingWindow) {
      if (missing) {
        return {
          status: 'undetermined',
          reason: `The company has not declared "${missing}", which decides when this obligation starts.`,
        };
      }
      return { status: 'out', reason: 'No applicability window matches this company.' };
    }

    if (operation.documentIssueDate < matchingWindow.from) {
      return {
        status: 'out',
        reason: `This obligation starts on ${matchingWindow.from} for this company.`,
      };
    }
    // `until` is exclusive (`obligation-v2.ts`), the same convention as every dated window there.
    if (matchingWindow.until !== undefined && operation.documentIssueDate >= matchingWindow.until) {
      return {
        status: 'out',
        reason: `This obligation ended on ${matchingWindow.until} for this company.`,
      };
    }
  }

  if (scope !== 'all') {
    const exempt = exemptOperationVerdict(scope, operation);
    if (exempt) return exempt;
  }

  return { status: 'in', scope };
}
